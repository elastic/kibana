/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import type {
  IndicesGetIndexTemplateIndexTemplateItem,
  IndicesIndexSettings,
  MappingProperty,
} from '@elastic/elasticsearch/lib/api/types';
import type { ToolingLog } from '@kbn/tooling-log';
import { getErrorMessage } from '../utils';
import { getDestinationInfo } from './reindex';

type Properties = Record<string, MappingProperty>;
type TimeSeriesWindow = 'replay' | 'live';

/** Longest `index.look_back_time` Elasticsearch accepts. Time series indices reject anything older. */
export const MAX_LOOK_BACK_TIME = '7d';
/** Look-ahead used by live ingest, leaving margin for the loader clock to run ahead of the cluster. */
export const LIVE_LOOK_AHEAD_TIME = '30m';
/**
 * Higher-priority template installed only while the destination data stream is created.
 * Elasticsearch copies `index.look_back_time` and `index.look_ahead_time` onto the first backing
 * index at that moment, and later updates do not move the window.
 */
const TIME_SERIES_WINDOW_TEMPLATE = 'snapshot-loader-time-series-window';
const MAX_LOOK_BACK_MS = 7 * 24 * 60 * 60 * 1000;

const WINDOW_SETTING = {
  replay: { key: 'look_back_time', value: MAX_LOOK_BACK_TIME },
  live: { key: 'look_ahead_time', value: LIVE_LOOK_AHEAD_TIME },
} as const;

/**
 * Creates each destination data stream and copies the time-series metric fields of its restored
 * indices onto it. Reindexing re-derives every other field type from the documents, but whether a
 * number is a counter, a gauge or a histogram was declared by the original writer and is not in the data.
 * A stream this does not succeed for is reported and left to the reindex, which then maps it
 * dynamically as before.
 */
export async function copySourceMappings({
  esClient,
  log,
  restoredIndices,
  originalIndices,
  maxTimestamp,
  timeSeriesWindow = 'replay',
}: {
  esClient: Client;
  log: ToolingLog;
  restoredIndices: string[];
  originalIndices: string[];
  maxTimestamp?: string;
  /** Replay raises look-back. Live leaves look-back at the default and sets look-ahead. */
  timeSeriesWindow?: 'replay' | 'live';
}): Promise<void> {
  const sourcesByDestination = new Map<string, string[]>();
  restoredIndices.forEach((restored, i) => {
    const { destIndex, isDataStream } = getDestinationInfo(originalIndices[i]);
    if (!isDataStream) {
      return;
    }
    sourcesByDestination.set(destIndex, [...(sourcesByDestination.get(destIndex) ?? []), restored]);
  });

  let indexTemplates: IndicesGetIndexTemplateIndexTemplateItem[] | undefined;
  for (const [dataStream, sources] of sourcesByDestination) {
    let createdWithWindow = false;
    try {
      const indexMode = await destinationIndexMode(esClient, dataStream);
      if (indexMode === 'time_series') {
        if (indexTemplates === undefined) {
          indexTemplates = await loadIndexTemplates(esClient, log);
        }
        createdWithWindow = await createTimeSeriesDataStream({
          esClient,
          log,
          dataStream,
          indexTemplates,
          timeSeriesWindow,
        });
      } else {
        await ensureDataStream(esClient, dataStream);
      }
    } catch (error) {
      log.warning(
        `Could not create data stream ${dataStream}; replay will reindex without it: ${getErrorMessage(
          error
        )}`
      );
      continue;
    }
    if (createdWithWindow && timeSeriesWindow === 'replay') {
      await warnIfOlderThanLookBack({
        esClient,
        log,
        dataStream,
        sourceIndices: sources,
        maxTimestamp,
      });
    }
    const applied = new Set<string>();
    for (const source of sources) {
      try {
        const response = await esClient.indices.getMapping({ index: source });
        const properties = metricProperties(response[source]?.mappings?.properties ?? {});
        const key = JSON.stringify(properties);
        if (Object.keys(properties).length === 0 || applied.has(key)) {
          continue;
        }
        applied.add(key);
        log.debug(`Copying metric mappings from ${source} to ${dataStream}`);
        await esClient.indices.putMapping({ index: dataStream, properties });
      } catch (error) {
        log.warning(
          `Could not copy metric mappings from ${source} to ${dataStream}; its metric fields will be mapped dynamically: ${getErrorMessage(
            error
          )}`
        );
      }
    }
  }
}

/**
 * Fields with a `time_series_metric` declaration, kept inside their parent objects. A parent keeps only
 * its type, its children and, for passthrough objects, the `priority` Elasticsearch requires to create one.
 */
export function metricProperties(properties: Properties): Properties {
  const kept: Properties = {};
  for (const [name, property] of Object.entries(properties)) {
    if ('properties' in property && property.properties) {
      const nested = metricProperties(property.properties as Properties);
      if (Object.keys(nested).length > 0) {
        const { type, priority } = property as { type?: string; priority?: number };
        kept[name] = {
          ...(type ? { type } : {}),
          ...(priority !== undefined ? { priority } : {}),
          properties: nested,
        } as MappingProperty;
      }
    } else if ('time_series_metric' in property) {
      kept[name] = property;
    }
  }
  return kept;
}

/**
 * Installs a template that carries the time series window, creates the data stream, then removes
 * the template. The first backing index keeps the window it was created with.
 * Returns whether this call created that index.
 */
async function createTimeSeriesDataStream({
  esClient,
  log,
  dataStream,
  indexTemplates,
  timeSeriesWindow,
}: {
  esClient: Client;
  log: ToolingLog;
  dataStream: string;
  indexTemplates: IndicesGetIndexTemplateIndexTemplateItem[];
  timeSeriesWindow: TimeSeriesWindow;
}): Promise<boolean> {
  const { key, value } = WINDOW_SETTING[timeSeriesWindow];
  if (await dataStreamExists(esClient, dataStream)) {
    log.warning(
      `Data stream ${dataStream} already exists, so its backing index keeps the ${key.replaceAll('_', ' ')} it was created with. ` +
        `Delete the data stream and run again to accept documents ${
          timeSeriesWindow === 'live' ? `up to ${value} ahead` : `up to ${value} old`
        }.`
    );
    return false;
  }

  const match = selectIndexTemplate(indexTemplates, dataStream);
  if (!match) {
    log.warning(
      `No index template matches ${dataStream}. Its ${key.replaceAll('_', ' ')} stays at the cluster default, so documents outside that window will be dropped.`
    );
    await ensureDataStream(esClient, dataStream);
    return false;
  }

  const base = match.index_template;
  let installed = false;
  try {
    try {
      await esClient.indices.putIndexTemplate({
        name: TIME_SERIES_WINDOW_TEMPLATE,
        index_patterns: [dataStream],
        composed_of: base.composed_of,
        priority: Number(base.priority ?? 0) + 1,
        data_stream: base.data_stream ?? {},
        template: {
          ...base.template,
          settings: settingsWithTimeSeriesWindow(base.template?.settings, key, value),
        },
        ...(base.version !== undefined ? { version: base.version } : {}),
        ...(base._meta !== undefined ? { _meta: base._meta } : {}),
        ...(base.allow_auto_create !== undefined
          ? { allow_auto_create: base.allow_auto_create }
          : {}),
        ...(base.ignore_missing_component_templates !== undefined
          ? {
              ignore_missing_component_templates: asNameList(
                base.ignore_missing_component_templates
              ),
            }
          : {}),
      });
      installed = true;
    } catch (error) {
      log.warning(
        `Could not set index.${key} for ${dataStream} before creating it. ` +
          `Documents outside the cluster default window will be dropped: ${getErrorMessage(error)}`
      );
      await ensureDataStream(esClient, dataStream);
      return false;
    }

    log.info(
      `Set index.${key} to ${value} on index template ${TIME_SERIES_WINDOW_TEMPLATE} before creating ${dataStream}`
    );
    await esClient.indices.createDataStream({ name: dataStream });
    return true;
  } catch (error) {
    if (getErrorMessage(error).includes('resource_already_exists_exception')) {
      log.warning(
        `Data stream ${dataStream} already exists, so its backing index keeps the ${key.replaceAll(
          '_',
          ' '
        )} it was created with. ` +
          `Delete the data stream and run again to accept documents ${
            timeSeriesWindow === 'live' ? `up to ${value} ahead` : `up to ${value} old`
          }.`
      );
      return false;
    }
    throw error;
  } finally {
    if (installed) {
      try {
        await esClient.indices.deleteIndexTemplate({ name: TIME_SERIES_WINDOW_TEMPLATE });
      } catch (error) {
        log.warning(
          `Could not remove index template ${TIME_SERIES_WINDOW_TEMPLATE}: ${getErrorMessage(error)}`
        );
      }
    }
  }
}

function settingsWithTimeSeriesWindow(
  settings: IndicesIndexSettings | undefined,
  key: 'look_back_time' | 'look_ahead_time',
  value: string
): IndicesIndexSettings {
  const next: IndicesIndexSettings = { ...settings };
  delete next[`index.${key}`];
  next.index = { ...(settings?.index ?? {}), [key]: value };
  return next;
}

function selectIndexTemplate(
  templates: IndicesGetIndexTemplateIndexTemplateItem[],
  dataStream: string
): IndicesGetIndexTemplateIndexTemplateItem | undefined {
  let best: { item: IndicesGetIndexTemplateIndexTemplateItem; priority: number } | undefined;
  for (const item of templates) {
    if (item.name === TIME_SERIES_WINDOW_TEMPLATE) {
      continue;
    }
    const patterns = asNameList(item.index_template.index_patterns);
    if (!patterns.some((pattern) => indexPatternMatches(String(pattern), dataStream))) {
      continue;
    }
    const priority = Number(item.index_template.priority ?? 0);
    if (!best || priority > best.priority) {
      best = { item, priority };
    }
  }
  return best?.item;
}

function asNameList(value: string | readonly string[]): string[] {
  return typeof value === 'string' ? [value] : [...value];
}

/** Elasticsearch index-pattern match: `*` is any sequence and `?` is one character. */
function indexPatternMatches(pattern: string, name: string): boolean {
  const expression = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${expression}$`).test(name);
}

async function destinationIndexMode(
  esClient: Client,
  dataStream: string
): Promise<string | undefined> {
  const response = await esClient.indices.simulateIndexTemplate({ name: dataStream });
  const settings = response.template?.settings;
  const nestedMode = settings?.index?.mode;
  if (typeof nestedMode === 'string') {
    return nestedMode;
  }
  return typeof settings?.mode === 'string' ? settings.mode : undefined;
}

async function loadIndexTemplates(
  esClient: Client,
  log: ToolingLog
): Promise<IndicesGetIndexTemplateIndexTemplateItem[]> {
  try {
    const response = await esClient.indices.getIndexTemplate();
    return response.index_templates ?? [];
  } catch (error) {
    log.warning(
      `Could not read index templates. Time series destinations keep the cluster default window: ${getErrorMessage(
        error
      )}`
    );
    return [];
  }
}

async function dataStreamExists(esClient: Client, dataStream: string): Promise<boolean> {
  try {
    await esClient.indices.getDataStream({ name: dataStream });
    return true;
  } catch (error) {
    const statusCode = (error as { meta?: { statusCode?: number } }).meta?.statusCode;
    if (statusCode === 404 || getErrorMessage(error).includes('index_not_found_exception')) {
      return false;
    }
    throw error;
  }
}

async function warnIfOlderThanLookBack({
  esClient,
  log,
  dataStream,
  sourceIndices,
  maxTimestamp,
}: {
  esClient: Client;
  log: ToolingLog;
  dataStream: string;
  sourceIndices: string[];
  maxTimestamp?: string;
}): Promise<void> {
  if (maxTimestamp == null) {
    return;
  }
  try {
    const minMs = await oldestTimestampMs(esClient, sourceIndices);
    const maxMs = timestampToEpochMs(maxTimestamp);
    if (minMs != null && maxMs != null && maxMs - minMs > MAX_LOOK_BACK_MS) {
      log.warning(
        `Time series data stream ${dataStream} has documents more than ${MAX_LOOK_BACK_TIME} older than the newest replayed @timestamp (${maxTimestamp}). ` +
          `Elasticsearch cannot index those documents, so the earliest ones in this stream will be rejected.`
      );
    }
  } catch (error) {
    log.warning(
      `Could not check whether ${dataStream} fits in ${MAX_LOOK_BACK_TIME}: ${getErrorMessage(error)}`
    );
  }
}

function timestampToEpochMs(value: string): number | null {
  const parsed = Date.parse(value);
  if (!Number.isNaN(parsed)) {
    return parsed;
  }
  const asNumber = Number(value);
  return Number.isFinite(asNumber) ? asNumber : null;
}

async function oldestTimestampMs(esClient: Client, indices: string[]): Promise<number | null> {
  const response = await esClient.search({
    index: indices,
    size: 0,
    ignore_unavailable: true,
    aggs: { min_ts: { min: { field: '@timestamp' } } },
  });
  const aggregations = response.aggregations as { min_ts?: { value?: number | null } } | undefined;
  const value = aggregations?.min_ts?.value;
  return typeof value === 'number' ? value : null;
}

async function ensureDataStream(esClient: Client, dataStream: string): Promise<void> {
  try {
    await esClient.indices.createDataStream({ name: dataStream });
  } catch (error) {
    if (!getErrorMessage(error).includes('resource_already_exists_exception')) {
      throw error;
    }
  }
}

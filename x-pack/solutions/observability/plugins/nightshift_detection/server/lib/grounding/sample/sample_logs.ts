/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import {
  readColumnNames,
  runGrounding,
  toRecords,
  toUnknownField,
} from '../queries/run_esql_query';
import type { EsqlCell, GroundingRun } from '../queries/run_esql_query';
import { composeSample } from '../queries/compose_queries';
import type { SampleOrder } from '../queries/compose_queries';
import { fitSampleToBudget } from '../fit_grounding_result';
import { GROUNDING_BOUNDS } from '../grounding_limits';
import { createEvidenceRowReference } from '../evidence_row_reference';
import type {
  GroundingOutcome,
  ResolvedScope,
  SampledCell,
  SampledRow,
  SampledRows,
} from '../types';

type SampleRecord = Record<string, EsqlCell>;

/** A record, the query that read it and its position there, which the row's ref names. */
interface ReadRecord {
  record: SampleRecord;
  query: string;
  index: number;
}

/** What a read asks for; a retry after a refused query changes it for every later read. */
interface ReadSettings {
  fields?: string[];
  withTimestamp: boolean;
  includeIdentity: boolean;
}

type ReadEnd = (direction: SampleOrder, limit?: number) => Promise<GroundingRun>;

/** Render multi-value and object cells as text. */
const toCell = (cell: EsqlCell): SampledCell => {
  if (typeof cell === 'string' || typeof cell === 'number' || typeof cell === 'boolean')
    return cell;
  return JSON.stringify(cell);
};

const documentIdentity = (record: SampleRecord) => {
  const { _index: index, _id: id } = record;
  return typeof index === 'string' && typeof id === 'string'
    ? JSON.stringify([index, id])
    : undefined;
};

/** Alternate the newest and oldest rows, so a cut keeps both ends; the longer side's rest follows. */
const interleave = <T>(newest: T[], oldest: T[]): T[] => [
  ...newest.flatMap((row, index) => (oldest[index] ? [row, oldest[index]] : [row])),
  ...oldest.slice(newest.length),
];

const isRefusedQuery = (run: GroundingRun): boolean =>
  run.result === 'error' && run.errorType === 'verification_exception';

/**
 * The first read. A refused query is retried without `_id`/`_index`, then without unknown names;
 * `settings` carries over so the other end asks for the same columns.
 */
const readFirstEnd = async ({
  scope,
  requestedFields,
  order,
  esClient,
  logger,
  abortSignal,
}: {
  scope: ResolvedScope;
  requestedFields?: string[];
  order: SampleOrder | 'both';
  esClient: ElasticsearchClient;
  logger: Logger;
  abortSignal?: AbortSignal;
}): Promise<
  | { refusal: GroundingOutcome<SampledRows> }
  | { run: GroundingRun; read: ReadEnd; settings: ReadSettings; unknownFields: string[] }
> => {
  const settings: ReadSettings = {
    fields: requestedFields?.length ? requestedFields : undefined,
    withTimestamp: true,
    includeIdentity: order === 'both' && scope.origin.type === 'source',
  };
  const read: ReadEnd = (direction, limit) =>
    runGrounding({
      esClient,
      logger,
      toQuery: () => composeSample(scope, { ...settings, order: direction, limit }),
      label: 'sample',
      abortSignal,
    });

  const firstOrder = order === 'oldest' ? 'oldest' : 'newest';
  let run = await read(firstOrder);
  if (settings.includeIdentity && isRefusedQuery(run)) {
    settings.includeIdentity = false;
    run = await read(firstOrder);
  }

  const { fields } = settings;
  let unknownFields: string[] = [];
  if (fields && isRefusedQuery(run)) {
    const columns = await readColumnNames({ scope, esClient, logger, abortSignal });
    // A partial list may lack a skipped cluster's fields, so it cannot say a name is unknown.
    if (!('result' in columns) && !columns.partial) {
      const known = new Set(columns.names);
      unknownFields = fields.filter((field) => !known.has(field));
      if (unknownFields.length === fields.length) {
        return { refusal: toUnknownField(unknownFields[0], columns.names) };
      }
      // Keep the names that exist, so one wrong name costs no extra call.
      const hasTimestamp = known.has('@timestamp');
      if (unknownFields.length > 0 || !hasTimestamp) {
        settings.fields = fields.filter((field) => known.has(field));
        settings.withTimestamp = hasTimestamp;
        run = await read(firstOrder);
      }
    }
  }
  return { run, read, settings, unknownFields };
};

/** Pairs the newest rows with the oldest so a cut keeps both ends; overlap is deduplicated. */
const mergeBothEnds = ({
  newestRows,
  opposite,
  half,
}: {
  newestRows: ReadRecord[];
  opposite?: GroundingRun;
  half: number;
}): ReadRecord[] => {
  if (opposite?.result !== 'read') {
    return interleave(newestRows.slice(0, half), newestRows.slice(half).reverse());
  }
  const oldest = toRecords(opposite.table).map((record, index) => ({
    record,
    query: opposite.query,
    index,
  }));
  const oldestIds = new Set(oldest.flatMap(({ record }) => documentIdentity(record) ?? []));
  const distinctNewest = newestRows.filter(({ record }) => {
    const identity = documentIdentity(record);
    return identity === undefined || !oldestIds.has(identity);
  });
  return interleave(distinctNewest, oldest);
};

/** The columns to return; unnamed, the ones that tell rows apart come first. */
const pickColumnNames = ({
  records,
  fields,
  includeIdentity,
  textFilterField,
}: {
  records: SampleRecord[];
  fields?: string[];
  includeIdentity: boolean;
  textFilterField?: string;
}): string[] => {
  // Metadata would crowd out the fields that describe a sparse row.
  const names = [...new Set(records.flatMap(Object.keys))].filter(
    (name) => !includeIdentity || (name !== '_id' && name !== '_index') || fields?.includes(name)
  );
  if (fields) return names;

  const leading = new Set(['@timestamp', 'message', textFilterField]);
  // Fields some rows hold, or with repeating values, tell rows apart; unique ids and constants do not.
  const rankOf = (name: string): number => {
    if (leading.has(name)) return 3;
    const cells = records.flatMap((record) => (record[name] == null ? [] : [record[name]]));
    const distinct = new Set(cells.map(toCell)).size;
    if (cells.length < records.length) return 2;
    if (distinct === 1) return 0;
    return distinct < records.length ? 2 : 1;
  };
  const ranks = new Map(names.map((name) => [name, rankOf(name)]));
  return names.sort((a, b) => (ranks.get(b) ?? 0) - (ranks.get(a) ?? 0));
};

/** The rows with their populated columns; a preview shows up to `max_sample_fields` of them. */
const toSampledRows = ({
  selectedRows,
  names,
  fields,
}: {
  selectedRows: ReadRecord[];
  names: string[];
  fields?: string[];
}): { rows: SampledRow[]; fieldsOmitted: boolean } => {
  const sampled = selectedRows.map(({ record, query, index }) => {
    const populated = names.filter((name) => record[name] != null);
    const shown = fields ? populated : populated.slice(0, GROUNDING_BOUNDS.max_sample_fields);
    return {
      row: {
        ref: createEvidenceRowReference({ query, index: index + 1 }),
        row: Object.fromEntries(shown.map((name) => [name, toCell(record[name])])),
      },
      omitted: shown.length < populated.length,
    };
  });
  return {
    rows: sampled.map(({ row }) => row),
    fieldsOmitted: sampled.some(({ omitted }) => omitted),
  };
};

/** Read named columns or preview populated fields when the agent does not know their names. */
export const sampleLogs = async ({
  scope,
  fields: requestedFields,
  order,
  esClient,
  logger,
  abortSignal,
}: {
  scope: ResolvedScope;
  fields?: string[];
  order: SampleOrder | 'both';
  esClient: ElasticsearchClient;
  logger: Logger;
  abortSignal?: AbortSignal;
}): Promise<GroundingOutcome<SampledRows>> => {
  const wildcard = requestedFields?.find((field) => field.includes('*'));
  if (wildcard !== undefined) {
    return {
      status: 'error',
      reason: `fields takes exact column names, not wildcards: ${wildcard}`,
    };
  }

  const first = await readFirstEnd({
    scope,
    requestedFields,
    order,
    esClient,
    logger,
    abortSignal,
  });
  if ('refusal' in first) return first.refusal;
  const { run, read, settings, unknownFields } = first;
  if (run.result === 'error') return { status: 'error', reason: run.message };

  const records = toRecords(run.table);
  if (records.length === 0) {
    return { status: 'empty', ...(run.partial ? { partial: true as const } : {}) };
  }

  const exceedsRowLimit = records.length > GROUNDING_BOUNDS.max_sample_rows;
  const half = Math.ceil(Math.min(records.length, GROUNDING_BOUNDS.max_sample_rows) / 2);
  const opposite = order === 'both' && exceedsRowLimit ? await read('oldest', half) : undefined;
  const newestRows = records.map((record, index) => ({ record, query: run.query, index }));
  const canSampleBoth = order === 'both' && (!exceedsRowLimit || opposite?.result === 'read');
  const selectedRows = canSampleBoth ? mergeBothEnds({ newestRows, opposite, half }) : newestRows;

  const names = pickColumnNames({
    records: selectedRows.map(({ record }) => record),
    fields: settings.fields,
    includeIdentity: settings.includeIdentity,
    textFilterField: scope.textFilterField,
  });
  const { rows, fieldsOmitted } = toSampledRows({
    selectedRows,
    names,
    fields: settings.fields,
  });
  const shown = new Set(rows.flatMap(({ row }) => Object.keys(row)));
  const oldestColumns = opposite?.result === 'read' ? (opposite.table.columns ?? []) : [];
  const fieldTypes = Object.fromEntries(
    [...(run.table.columns ?? []), ...oldestColumns].flatMap(({ name, type }) =>
      type && shown.has(name) ? [[name, type]] : []
    )
  );
  const partial = run.partial || (opposite && (opposite.result === 'error' || opposite.partial));

  return {
    status: 'found',
    ...(partial ? { partial: true as const } : {}),
    ...fitSampleToBudget(
      {
        rows,
        truncated: exceedsRowLimit,
        ...(!settings.fields && Object.keys(fieldTypes).length > 0 && { field_types: fieldTypes }),
        ...(opposite?.result === 'error' ? { oldest_read_failed: true as const } : {}),
        ...(fieldsOmitted ? { fields_omitted: true } : {}),
        ...(unknownFields.length > 0 ? { unknown_fields: unknownFields } : {}),
        ...(scope.origin.type === 'source'
          ? {
              query: run.query,
              ...(opposite?.result === 'read' ? { oldest_query: opposite.query } : {}),
            }
          : {}),
      },
      canSampleBoth ? 2 : 1
    ),
  };
};

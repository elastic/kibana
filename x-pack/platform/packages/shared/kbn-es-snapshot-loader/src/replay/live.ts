/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import type {
  QueryDslQueryContainer,
  Sort,
  SortResults,
} from '@elastic/elasticsearch/lib/api/types';
import type { ToolingLog } from '@kbn/tooling-log';
import type { LiveConfig, LoadResult } from '../types';
import { extractDataStreamName, getMissingDataStreams, getErrorMessage } from '../utils';
import { getSnapshotMetadata, generateRepoName } from '../repository';
import {
  filterIndicesToRestore,
  restoreIndices,
  waitForRestoredIndicesToBeActive,
} from '../restore/restore';
import { cleanupSnapshotLoad } from './cleanup';
import { copySourceMappings } from './mappings';
import { createTimestampPipeline, shiftTimestampMs } from './pipeline';
import { getDestinationInfo, type DestinationInfo } from './reindex';
import { getTimestampBoundsFromData, TEMP_INDEX_PREFIX } from './timestamps';

export const DEFAULT_LIVE_BUCKET_SIZE_MS = 1000;
const SEARCH_PAGE_SIZE = 500;
const BULK_CHUNK_SIZE = 500;
const PIT_KEEP_ALIVE = '5m';
/** Default time-series look-back. Live does not raise it; lag beyond this drops metrics. */
const DEFAULT_LOOK_BACK_MS = 2 * 60 * 60 * 1000;
// `_shard_doc` is only valid inside a point in time. `_id` needs fielddata, which is disabled by
// default and unsupported on time series indices.
const TIMESTAMP_PAGE_SORT: Sort = [
  { '@timestamp': { order: 'asc' } },
  { _shard_doc: { order: 'asc' } },
];
const UNTIMED_PAGE_SORT: Sort = [{ _shard_doc: { order: 'asc' } }];

export interface IndexTimeBounds {
  index: string;
  minMs: number;
  maxMs: number;
}

interface EsqlResponse {
  columns: Array<{ name: string }>;
  values: unknown[][];
}

interface SearchHit {
  _index?: string;
  _source?: Record<string, unknown>;
  sort?: SortResults;
}

interface SearchResponse {
  hits?: { hits?: SearchHit[] };
  pit_id?: string;
}

type BulkOperation = Record<string, { _index: string }>;

/** Exclusive end of the window starting at `cursorMs`. The final window includes `maxMs`. */
export function exclusiveWindowEnd(cursorMs: number, bucketSizeMs: number, maxMs: number): number {
  const end = cursorMs + bucketSizeMs;
  return end > maxMs ? maxMs + 1 : end;
}

/**
 * End of the next write. Fully elapsed buckets are coalesced into one range when the clock
 * is already past them.
 */
export function resolveLiveWindowEnd({
  cursorMs,
  bucketSizeMs,
  minMs,
  maxMs,
  replayStartMs,
  nowMs,
}: {
  cursorMs: number;
  bucketSizeMs: number;
  minMs: number;
  maxMs: number;
  replayStartMs: number;
  nowMs: number;
}): number {
  const naturalEnd = exclusiveWindowEnd(cursorMs, bucketSizeMs, maxMs);
  const bucketsElapsed = Math.floor((nowMs - replayStartMs) / bucketSizeMs);
  const coalescedEnd = Math.min(maxMs + 1, minMs + bucketsElapsed * bucketSizeMs);
  return Math.max(naturalEnd, coalescedEnd);
}

/** Temp indices whose original timestamps overlap the half-open window `[startMs, endMs)`. */
export function indicesInWindow(
  bounds: IndexTimeBounds[],
  startMs: number,
  endMs: number
): string[] {
  return bounds
    .filter((bound) => bound.maxMs >= startMs && bound.minMs < endMs)
    .map((bound) => bound.index);
}

/** Waits `ms`, or returns early when `signal` aborts. */
export function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const onAbort = () => finish();
    const timer = setTimeout(finish, ms);
    function finish() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * First signal aborts `controller`. A second signal exits immediately.
 * Returns a function that removes the listeners.
 */
export function listenForLiveAbort(log: ToolingLog, controller: AbortController): () => void {
  let aborting = false;
  const onSignal = (signal: NodeJS.Signals) => {
    if (aborting) {
      process.exit(signal === 'SIGINT' ? 130 : 143);
    }
    aborting = true;
    log.warning(`Received ${signal}, stopping live ingest and cleaning up...`);
    controller.abort();
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  return () => {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
  };
}

function esqlValue(
  columns: Array<{ name: string }>,
  row: unknown[],
  name: string,
  fallbackIndex: number
): unknown {
  const index = columns.findIndex((column) => column.name === name);
  return row[index === -1 ? fallbackIndex : index];
}

function timestampToEpochMs(value: string): number | null {
  const parsed = Date.parse(value);
  if (!Number.isNaN(parsed)) {
    return parsed;
  }
  const asNumber = Number(value);
  return Number.isFinite(asNumber) ? asNumber : null;
}

function destinationForRestoredIndex(restoredIndex: string): DestinationInfo {
  const original = restoredIndex.startsWith(TEMP_INDEX_PREFIX)
    ? restoredIndex.slice(TEMP_INDEX_PREFIX.length)
    : restoredIndex;
  return getDestinationInfo(original);
}

function shiftSourceTimestamp(
  source: Record<string, unknown>,
  anchorMs: number,
  nowMs: number
): Record<string, unknown> {
  const raw = source['@timestamp'];
  if (raw == null) {
    return source;
  }
  const originalMs = typeof raw === 'number' ? raw : Date.parse(String(raw));
  if (Number.isNaN(originalMs)) {
    return source;
  }
  return {
    ...source,
    '@timestamp': new Date(shiftTimestampMs(originalMs, anchorMs, nowMs)).toISOString(),
  };
}

async function getPerIndexBounds({
  esClient,
  log,
  tempIndices,
}: {
  esClient: Client;
  log: ToolingLog;
  tempIndices: string[];
}): Promise<IndexTimeBounds[] | undefined> {
  // `_index` is not a column until FROM requests it. Without METADATA the query fails
  // verification and every window falls back to reading every temp index.
  const query = `FROM ${tempIndices.join(',')} METADATA _index
| STATS min_ts = MIN(\`@timestamp\`), max_ts = MAX(\`@timestamp\`) BY _index
| KEEP _index, min_ts, max_ts`;

  try {
    const response = (await esClient.esql.query({ query })) as unknown as EsqlResponse;
    const columns = response.columns ?? [];
    const bounds: IndexTimeBounds[] = [];
    for (const row of response.values ?? []) {
      const index = esqlValue(columns, row, '_index', 0);
      const minValue = esqlValue(columns, row, 'min_ts', 1);
      const maxValue = esqlValue(columns, row, 'max_ts', 2);
      const minMs = minValue == null ? null : timestampToEpochMs(String(minValue));
      const maxMs = maxValue == null ? null : timestampToEpochMs(String(maxValue));
      if (typeof index !== 'string' || minMs == null || maxMs == null) {
        continue;
      }
      bounds.push({ index, minMs, maxMs });
    }
    return bounds.length > 0 ? bounds : undefined;
  } catch (error) {
    log.warning(
      `Could not read per-index timestamp bounds; each window will read every temp index: ${getErrorMessage(
        error
      )}`
    );
    return undefined;
  }
}

async function searchPage({
  esClient,
  pitId,
  query,
  sort,
  searchAfter,
  signal,
}: {
  esClient: Client;
  pitId: string;
  query: QueryDslQueryContainer;
  sort: Sort;
  searchAfter?: SortResults;
  signal?: AbortSignal;
}): Promise<{ hits: SearchHit[]; pitId?: string }> {
  const response = (await esClient.search(
    {
      size: SEARCH_PAGE_SIZE,
      query,
      sort,
      pit: { id: pitId, keep_alive: PIT_KEEP_ALIVE },
      ...(searchAfter && { search_after: searchAfter }),
    },
    { signal }
  )) as SearchResponse;
  return { hits: response.hits?.hits ?? [], pitId: response.pit_id };
}

async function bulkHits({
  esClient,
  log,
  hits,
  pipelineName,
  anchorMs,
  nowMs,
  shouldUseInlineScript,
  signal,
  destinations,
}: {
  esClient: Client;
  log: ToolingLog;
  hits: SearchHit[];
  pipelineName: string;
  anchorMs: number;
  nowMs: number;
  shouldUseInlineScript?: (destIndex: string) => boolean;
  signal?: AbortSignal;
  destinations: Set<string>;
}): Promise<number> {
  const pipelined: BulkOperation[] = [];
  const inline: BulkOperation[] = [];
  const pipelinedSources: Array<Record<string, unknown>> = [];
  const inlineSources: Array<Record<string, unknown>> = [];

  for (const hit of hits) {
    if (!hit._index || !hit._source) {
      continue;
    }
    const { destIndex, isDataStream } = destinationForRestoredIndex(hit._index);
    destinations.add(destIndex);
    const action: BulkOperation = isDataStream
      ? { create: { _index: destIndex } }
      : { index: { _index: destIndex } };
    if (shouldUseInlineScript?.(destIndex)) {
      inline.push(action);
      inlineSources.push(shiftSourceTimestamp(hit._source, anchorMs, nowMs));
    } else {
      pipelined.push(action);
      pipelinedSources.push(hit._source);
    }
  }

  await flushBulk({
    esClient,
    log,
    actions: pipelined,
    sources: pipelinedSources,
    pipelineName,
    signal,
  });
  await flushBulk({ esClient, log, actions: inline, sources: inlineSources, signal });
  return pipelined.length + inline.length;
}

async function flushBulk({
  esClient,
  log,
  actions,
  sources,
  pipelineName,
  signal,
}: {
  esClient: Client;
  log: ToolingLog;
  actions: BulkOperation[];
  sources: Array<Record<string, unknown>>;
  pipelineName?: string;
  signal?: AbortSignal;
}): Promise<void> {
  for (let offset = 0; offset < actions.length; offset += BULK_CHUNK_SIZE) {
    const actionSlice = actions.slice(offset, offset + BULK_CHUNK_SIZE);
    const sourceSlice = sources.slice(offset, offset + BULK_CHUNK_SIZE);
    const operations: Array<BulkOperation | Record<string, unknown>> = [];
    actionSlice.forEach((action, index) => {
      operations.push(action, sourceSlice[index]);
    });
    const response = await esClient.bulk(
      { operations, ...(pipelineName && { pipeline: pipelineName }) },
      { signal }
    );
    if (!response.errors) {
      continue;
    }
    const failed = response.items.find((item) => {
      const operation = item.create ?? item.index;
      return operation?.error != null;
    });
    const operation = failed?.create ?? failed?.index;
    const reason = operation?.error?.reason ?? 'unknown bulk error';
    log.error(`Live bulk failed: ${reason}`);
    throw new Error(`Live bulk failed: ${reason}`);
  }
}

async function writeMatchingDocuments({
  esClient,
  log,
  indices,
  query,
  sort,
  pipelineName,
  anchorMs,
  nowMs,
  shouldUseInlineScript,
  signal,
  destinations,
}: {
  esClient: Client;
  log: ToolingLog;
  indices: string[];
  query: QueryDslQueryContainer;
  sort: Sort;
  pipelineName: string;
  anchorMs: number;
  nowMs: number;
  shouldUseInlineScript?: (destIndex: string) => boolean;
  signal?: AbortSignal;
  destinations: Set<string>;
}): Promise<number> {
  if (indices.length === 0 || signal?.aborted) {
    return 0;
  }
  const opened = await esClient.openPointInTime(
    {
      index: indices.join(','),
      keep_alive: PIT_KEEP_ALIVE,
      ignore_unavailable: true,
    },
    { signal }
  );
  let pitId = opened.id;
  let written = 0;
  try {
    let searchAfter: SortResults | undefined;
    while (!signal?.aborted) {
      const page = await searchPage({ esClient, pitId, query, sort, searchAfter, signal });
      if (page.pitId) {
        pitId = page.pitId;
      }
      const { hits } = page;
      if (hits.length === 0) {
        return written;
      }
      written += await bulkHits({
        esClient,
        log,
        hits,
        pipelineName,
        anchorMs,
        nowMs,
        shouldUseInlineScript,
        signal,
        destinations,
      });
      const lastSort = hits[hits.length - 1]?.sort;
      if (!lastSort || hits.length < SEARCH_PAGE_SIZE) {
        return written;
      }
      searchAfter = lastSort;
    }
  } finally {
    try {
      await esClient.closePointInTime({ id: pitId });
    } catch (error) {
      log.debug(`Could not close point in time: ${getErrorMessage(error)}`);
    }
  }
  return written;
}

export async function ingestLiveWindows({
  esClient,
  log,
  restoredIndices,
  bounds,
  minMs,
  maxMs,
  bucketSizeMs,
  replayStartMs,
  anchorTimestamp,
  pipelineName,
  shouldUseInlineScript,
  signal,
  now = Date.now,
  sleep = sleepWithAbort,
}: {
  esClient: Client;
  log: ToolingLog;
  restoredIndices: string[];
  bounds: IndexTimeBounds[] | undefined;
  minMs: number;
  maxMs: number;
  bucketSizeMs: number;
  replayStartMs: number;
  anchorTimestamp: string;
  pipelineName: string;
  shouldUseInlineScript?: (destIndex: string) => boolean;
  signal?: AbortSignal;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}): Promise<string[]> {
  const destinations = new Set<string>();
  const anchorMs = timestampToEpochMs(anchorTimestamp);
  if (anchorMs == null) {
    throw new Error(`Could not parse anchor timestamp ${anchorTimestamp}`);
  }
  let cursorMs = minMs;
  let warnedLag = false;
  let isFirstWindow = true;
  let totalWritten = 0;

  while (cursorMs <= maxMs && !signal?.aborted) {
    const naturalEnd = exclusiveWindowEnd(cursorMs, bucketSizeMs, maxMs);
    const dueAtMs = replayStartMs + (naturalEnd - minMs);
    await sleep(Math.max(0, dueAtMs - now()), signal);
    if (signal?.aborted) {
      break;
    }

    const endMs = resolveLiveWindowEnd({
      cursorMs,
      bucketSizeMs,
      minMs,
      maxMs,
      replayStartMs,
      nowMs: now(),
    });
    const lagMs = now() - (replayStartMs + (endMs - minMs));
    if (endMs - cursorMs > bucketSizeMs) {
      log.info(
        `Live ingest fell behind; writing ${endMs - cursorMs}ms of data in one bulk to catch up`
      );
    }
    if (!warnedLag && lagMs > DEFAULT_LOOK_BACK_MS) {
      warnedLag = true;
      log.warning(
        `Live ingest is more than 2h behind. Time series documents older than the default look-back will be rejected.`
      );
    }

    const indices = bounds ? indicesInWindow(bounds, cursorMs, endMs) : restoredIndices;
    log.debug(
      `Live window ${new Date(cursorMs).toISOString()} to ${new Date(endMs).toISOString()} across ${indices.length} temp indices`
    );
    let written = 0;
    try {
      written = await writeMatchingDocuments({
        esClient,
        log,
        indices,
        query: {
          range: {
            '@timestamp': {
              gte: new Date(cursorMs).toISOString(),
              lt: new Date(endMs).toISOString(),
            },
          },
        },
        sort: TIMESTAMP_PAGE_SORT,
        pipelineName,
        anchorMs,
        nowMs: replayStartMs,
        shouldUseInlineScript,
        signal,
        destinations,
      });
      if (isFirstWindow) {
        written += await writeMatchingDocuments({
          esClient,
          log,
          indices: restoredIndices,
          query: { bool: { must_not: { exists: { field: '@timestamp' } } } },
          sort: UNTIMED_PAGE_SORT,
          pipelineName,
          anchorMs,
          nowMs: replayStartMs,
          shouldUseInlineScript,
          signal,
          destinations,
        });
        isFirstWindow = false;
      }
    } catch (error) {
      if (signal?.aborted) {
        break;
      }
      throw error;
    }
    if (written > 0) {
      totalWritten += written;
      log.info(
        `Indexed ${written} documents (${totalWritten} total) through ${new Date(
          endMs
        ).toISOString()}`
      );
    }
    if (destinations.size > 0) {
      try {
        await esClient.indices.refresh({ index: [...destinations].join(',') }, { signal });
      } catch (error) {
        log.debug(`Could not refresh live destinations: ${getErrorMessage(error)}`);
      }
    }
    cursorMs = endMs;
  }

  return [...destinations];
}

export async function liveSnapshot(config: LiveConfig): Promise<LoadResult> {
  const {
    esClient,
    log,
    repository,
    snapshotName,
    patterns,
    shouldUseInlineScript,
    beforeReindex,
    indexSettings,
    signal: externalSignal,
    now,
    sleep,
  } = config;
  const bucketSizeMs = config.bucketSizeMs ?? DEFAULT_LIVE_BUCKET_SIZE_MS;
  if (!Number.isInteger(bucketSizeMs) || bucketSizeMs < 1) {
    throw new Error('bucketSizeMs must be a positive integer');
  }

  const result: LoadResult = {
    success: false,
    snapshotName: '',
    restoredIndices: [],
    reindexedIndices: [],
    maxTimestamp: '',
    errors: [],
  };

  const repoName = generateRepoName();
  const pipelineName = `snapshot-loader-timestamp-pipeline-${repoName}`;
  const abortController = new AbortController();
  if (externalSignal?.aborted) {
    abortController.abort();
  } else {
    externalSignal?.addEventListener('abort', () => abortController.abort(), { once: true });
  }
  const stopListening = listenForLiveAbort(log, abortController);
  const signal = abortController.signal;

  try {
    repository.validate();

    log.info('Step 1/4: Registering snapshot repository...');
    await repository.register({ esClient, log, repoName });

    log.info('Step 2/4: Retrieving snapshot metadata...');
    const snapshotInfo = await getSnapshotMetadata({ esClient, log, repoName, snapshotName });
    result.snapshotName = snapshotInfo.snapshot;

    const indicesToRestore = filterIndicesToRestore(snapshotInfo.indices, patterns);
    log.info(`Found ${indicesToRestore.length} indices matching patterns: ${patterns.join(', ')}`);
    if (indicesToRestore.length === 0) {
      throw new Error(
        `No indices in snapshot match the specified patterns: ${patterns.join(', ')}. ` +
          `Available indices: ${snapshotInfo.indices.slice(0, 10).join(', ')}${
            snapshotInfo.indices.length > 10 ? '...' : ''
          }`
      );
    }

    log.info('Step 3/4: Restoring to temporary indices...');
    const restoredIndices = await restoreIndices({
      esClient,
      log,
      repoName,
      snapshotName: snapshotInfo.snapshot,
      indices: indicesToRestore,
      renamePattern: '(.+)',
      renameReplacement: `${TEMP_INDEX_PREFIX}$1`,
      indexSettings,
    });
    result.restoredIndices = restoredIndices;

    if (indexSettings !== undefined) {
      await waitForRestoredIndicesToBeActive({ esClient, restoredIndices });
    }

    const destinationIndices = [
      ...new Set(indicesToRestore.map((idx) => getDestinationInfo(idx).destIndex)),
    ];
    if (beforeReindex) {
      await beforeReindex({
        esClient,
        log,
        originalIndices: indicesToRestore,
        restoredIndices,
        destinationIndices,
      });
    }

    if (signal.aborted) {
      throw new Error('Live ingest interrupted');
    }

    const { minTimestamp, maxTimestamp } = await getTimestampBoundsFromData({
      esClient,
      log,
      tempIndices: restoredIndices,
    });
    result.maxTimestamp = maxTimestamp;
    const minMs = timestampToEpochMs(minTimestamp);
    const maxMs = timestampToEpochMs(maxTimestamp);
    if (minMs == null || maxMs == null) {
      throw new Error('Failed to derive timestamp bounds from restored data');
    }
    const replayStartMs = (now ?? Date.now)();
    const durationMs = maxMs - minMs;
    log.info(
      `Live ingest will run for ${durationMs}ms, writing a ${bucketSizeMs}ms bucket at a time`
    );

    await createTimestampPipeline({
      esClient,
      log,
      pipelineName,
      anchorTimestamp: minTimestamp,
      nowMs: replayStartMs,
    });
    await copySourceMappings({
      esClient,
      log,
      restoredIndices,
      originalIndices: indicesToRestore,
      timeSeriesWindow: 'live',
    });

    log.info('Step 4/4: Indexing each time window...');
    const perIndexBounds = await getPerIndexBounds({ esClient, log, tempIndices: restoredIndices });
    const reindexedIndices = await ingestLiveWindows({
      esClient,
      log,
      restoredIndices,
      bounds: perIndexBounds,
      minMs,
      maxMs,
      bucketSizeMs,
      replayStartMs,
      anchorTimestamp: minTimestamp,
      pipelineName,
      shouldUseInlineScript,
      signal,
      now,
      sleep,
    });
    result.reindexedIndices = reindexedIndices;

    if (signal.aborted) {
      throw new Error('Live ingest interrupted');
    }

    const expectedDataStreams = new Set(
      indicesToRestore
        .map((index) => extractDataStreamName(index))
        .filter((name): name is string => name != null)
    );
    const missingDataStreams = await getMissingDataStreams({
      esClient,
      dataStreamNames: expectedDataStreams,
    });
    if (missingDataStreams.length > 0) {
      log.warning(
        `Some expected data streams were not created: ${missingDataStreams.join(', ')}. ` +
          `Live ingest may have created regular indices instead. ` +
          `Ensure the cluster contains a matching index template with data streams enabled.`
      );
    }

    result.success = true;
    log.info(`Live ingest completed: ${reindexedIndices.length} destination indices written`);
  } catch (error) {
    const message = getErrorMessage(error);
    result.errors.push(message);
    if (signal.aborted || message === 'Live ingest interrupted') {
      log.warning('Live ingest interrupted');
    } else {
      log.error(`Snapshot live ingest failed: ${message}`);
    }
  } finally {
    log.debug('Cleaning up...');
    try {
      await cleanupSnapshotLoad({
        esClient,
        log,
        repoName,
        pipelineName,
        restoredIndices: result.restoredIndices,
      });
    } finally {
      stopListening();
    }
  }

  return result;
}

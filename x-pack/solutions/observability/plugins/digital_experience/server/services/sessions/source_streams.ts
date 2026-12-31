/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { OTEL_EVENT_NAME } from '@kbn/apm-types';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { escapeStringValue } from '@kbn/esql-utils';
import { EVENT_REPLAY_START, OTEL_REPLAY_LOGS_INDEX } from '../../../common/otel_data';
import {
  NULLIFY_UNMAPPED_FIELDS,
  SOURCE_SERVICE_NAME_FIELD,
  SOURCE_SESSION_ID_FIELD,
} from '../../../common/otel_source_fields';
import { describeError } from '../../lib/helpers/errors';
import { stringOrNull } from '../../lib/helpers/values';
import { toEsqlRows } from './summary_documents';
import type { RebuildWindow, SessionEvents, SummaryQuery } from './summary_queries';

// Matches `.ds-<data stream>-YYYY.MM.DD-NNNNNN` and `.fs-` failure-store backing indices.
const BACKING_INDEX = /^\.(?:ds|fs)-(.+)-\d{4}\.\d{2}\.\d{2}-\d+$/;

/** Returns the data stream name for a backing index, or the index name as-is. */
export const dataStreamOf = (index: string): string => BACKING_INDEX.exec(index)?.[1] ?? index;

/** Narrowed concrete source expressions discovered for a window's rebuild range. */
export interface DiscoveredSources {
  /** Concrete telemetry data streams/indices for summary queries; undefined falls back to static pattern. */
  all?: string;
  /** Subset of `all` holding logs (for log-only companions like mobile crash groups). */
  logs?: string;
  /** Subset of `all` holding traces (for trace-only supplements like mobile request durations). */
  traces?: string;
  /** Whether `logs-rum.replay.otel-*` has any matching `elastic.replay.start` in the window. */
  hasReplay: boolean;
}

/**
 * Finds the concrete backing indices carrying matching platform events in `[rebuildFrom, changedTo)`.
 * `_index` is constant per shard, so ES|QL hashes one group key per shard rather than per document.
 */
export const discoverStreamsQuery = (
  window: RebuildWindow,
  events: SessionEvents
): SummaryQuery => {
  // Inject `METADATA _index` right after the `FROM <sources>` line.
  const base = events('rebuild_from', 'changed_to').replace(/^(FROM [^\n]+)/, '$1 METADATA _index');
  return {
    query: `${NULLIFY_UNMAPPED_FIELDS}
${base}
| STATS BY _index
| LIMIT 1000`,
    params: [{ rebuild_from: window.rebuildFrom }, { changed_to: window.changedTo }],
  };
};

/** Cheap `LIMIT 1` probe for whether any matching `elastic.replay.start` exists in the window. */
export const replayPresenceQuery = (
  window: RebuildWindow,
  platformCondition: string
): SummaryQuery => ({
  query: `${NULLIFY_UNMAPPED_FIELDS}
FROM ${OTEL_REPLAY_LOGS_INDEX}
| WHERE @timestamp >= ?rebuild_from AND @timestamp < ?changed_to
  AND ${platformCondition}
  AND ${OTEL_EVENT_NAME} == ${escapeStringValue(EVENT_REPLAY_START)}
  AND ${SOURCE_SESSION_ID_FIELD} IS NOT NULL AND ${SOURCE_SESSION_ID_FIELD} != ""
  AND ${SOURCE_SERVICE_NAME_FIELD} IS NOT NULL AND ${SOURCE_SERVICE_NAME_FIELD} != ""
| KEEP @timestamp
| LIMIT 1`,
  params: [{ rebuild_from: window.rebuildFrom }, { changed_to: window.changedTo }],
});

/** Deduplicates discovered backing indices into concrete data stream expressions. */
export const buildDiscoveredSources = (
  indices: readonly string[],
  hasReplay: boolean
): DiscoveredSources => {
  const streams = [...new Set(indices.map(dataStreamOf).filter((s) => s.length > 0))].sort();
  if (streams.length === 0) {
    return { hasReplay };
  }
  const logs = streams.filter((stream) => stream.startsWith('logs-'));
  const traces = streams.filter((stream) => stream.startsWith('traces-'));
  return {
    all: streams.join(', '),
    ...(logs.length > 0 ? { logs: logs.join(', ') } : {}),
    ...(traces.length > 0 ? { traces: traces.join(', ') } : {}),
    hasReplay,
  };
};

/**
 * Discovers which concrete data streams hold matching events in `window` and whether any replay
 * start records exist, so subsequent batch queries only fan out to shards with relevant data.
 * Falls back to static source patterns on any unexpected error.
 */
export const discoverWindowSources = async ({
  esClient,
  window,
  events,
  replayCondition,
  signal,
  logger,
}: {
  esClient: ElasticsearchClient;
  window: RebuildWindow;
  events: SessionEvents;
  replayCondition?: string;
  signal: AbortSignal;
  logger: Logger;
}): Promise<DiscoveredSources> => {
  const [streamsResult, replayResult] = await Promise.allSettled([
    esClient.esql.query(
      { ...discoverStreamsQuery(window, events), allow_partial_results: false },
      { signal }
    ),
    replayCondition
      ? esClient.esql.query(
          { ...replayPresenceQuery(window, replayCondition), allow_partial_results: false },
          { signal }
        )
      : Promise.resolve(null),
  ]);

  let indices: string[] = [];
  if (streamsResult.status === 'fulfilled') {
    indices = toEsqlRows(streamsResult.value)
      .map((row) => stringOrNull(row._index))
      .filter((name): name is string => name !== null);
  } else {
    if (signal.aborted) {
      throw streamsResult.reason;
    }
    logger.debug(
      `Could not narrow session source streams; falling back to wildcard pattern: ${describeError(
        streamsResult.reason
      )}`
    );
  }

  // If the replay probe fails (other than abort), assume replay may exist so `has_replay` is not dropped.
  let hasReplay = false;
  if (replayCondition) {
    if (replayResult.status === 'fulfilled') {
      hasReplay = (replayResult.value?.values.length ?? 0) > 0;
    } else if (signal.aborted) {
      throw replayResult.reason;
    } else {
      hasReplay = true;
    }
  }

  return buildDiscoveredSources(indices, hasReplay);
};

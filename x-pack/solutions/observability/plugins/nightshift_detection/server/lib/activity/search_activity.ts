/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { ActivityEntry, ActivityResponse } from '../../../common/activity';
import { EngineHttpError } from '../errors/engine_http_error';
import { ACTIVITY_DATA_STREAM } from './activity_data_stream';

/** What `GET /activity` filters the space's entries by. */
export interface ActivityFilters {
  spaceId: string;
  runId?: string;
  eventId?: string;
  strategy?: string;
  /**
   * `[from, to)` on `@timestamp`, in epoch milliseconds. The time an entry was recorded, not stored:
   * a run's entries become searchable only once it ends, so `from` is not a polling bookmark.
   */
  from?: number;
  to?: number;
  size: number;
  /** The cursor the previous page returned. */
  searchAfter?: string;
}

/** Newest first across runs; the recorder's sequence breaks ties within a run, the run id across runs. */
const SORT: estypes.SortCombinations[] = [
  { '@timestamp': 'desc' },
  { sequence: 'desc' },
  { run_id: 'desc' },
];

/** One run in the order its recorder set, so a clock that steps back mid-run cannot reorder it. */
const RUN_SORT: estypes.SortCombinations[] = [
  { sequence: 'desc' },
  { '@timestamp': 'desc' },
  { run_id: 'desc' },
];

/** The type of each sort value ES returns, the same for both sorts: two numbers, then `run_id`. */
const CURSOR_VALUE_TYPES = ['number', 'number', 'string'] as const;

/** A cursor is the sort values of a page's last entry; anything else is the caller's mistake. */
const parseCursor = (cursor: string): estypes.SortResults => {
  let values: unknown;
  try {
    values = JSON.parse(cursor);
  } catch (error) {
    values = undefined;
  }
  if (
    !Array.isArray(values) ||
    values.length !== CURSOR_VALUE_TYPES.length ||
    !values.every((value, index) => typeof value === CURSOR_VALUE_TYPES[index])
  ) {
    throw new EngineHttpError('search_after is not a cursor this route returned.', 400);
  }
  return values;
};

/**
 * Reads a page of the space's activity entries, newest first, as kibana_system. A space whose
 * engine never stored an entry reads as empty, and the read never creates the data stream.
 */
export const searchActivity = async ({
  esClient,
  filters: { spaceId, runId, eventId, strategy, from, to, size, searchAfter },
}: {
  esClient: ElasticsearchClient;
  filters: ActivityFilters;
}): Promise<ActivityResponse> => {
  const filter: estypes.QueryDslQueryContainer[] = [
    { term: { space_id: spaceId } },
    ...(runId !== undefined ? [{ term: { run_id: runId } }] : []),
    ...(eventId !== undefined ? [{ term: { event_id: eventId } }] : []),
    ...(strategy !== undefined ? [{ term: { strategy } }] : []),
    ...(from !== undefined || to !== undefined
      ? [{ range: { '@timestamp': { gte: from, lt: to, format: 'epoch_millis' } } }]
      : []),
  ];

  const { hits } = await esClient.search<ActivityEntry>({
    index: ACTIVITY_DATA_STREAM,
    ignore_unavailable: true,
    allow_no_indices: true,
    // A short page ends the log for the caller, so a failed shard must fail the read, not shorten it.
    allow_partial_search_results: false,
    size,
    sort: runId === undefined ? SORT : RUN_SORT,
    query: { bool: { filter } },
    ...(searchAfter !== undefined ? { search_after: parseCursor(searchAfter) } : {}),
  });

  const entries = hits.hits.flatMap(({ _source: source }) => (source ? [source] : []));
  const last = hits.hits[hits.hits.length - 1];

  return {
    entries,
    // A full page may have more after it; a short one is the last.
    ...(hits.hits.length === size && last?.sort ? { search_after: JSON.stringify(last.sort) } : {}),
  };
};

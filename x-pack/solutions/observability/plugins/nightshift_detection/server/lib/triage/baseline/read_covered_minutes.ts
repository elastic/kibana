/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { MINUTE_MS } from '../../../../common/time';
import { ACTIVITY_DATA_STREAM } from '../../activity/activity_data_stream';

const MAX_WINDOWS = 500;

const toEpoch = (value: unknown): number | undefined => {
  if (typeof value === 'number') {
    return value;
  }
  const parsed = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? undefined : parsed;
};

/** Minutes of `[from, to)` a run of `strategy` covered, oldest first; uncovered minutes are not zero readings. */
export const readCoveredMinutes = async ({
  esClient,
  spaceId,
  strategy,
  from,
  to,
  abortSignal,
}: {
  esClient: ElasticsearchClient;
  spaceId: string;
  strategy: string;
  from: number;
  to: number;
  abortSignal?: AbortSignal;
}): Promise<number[]> => {
  const response = await esClient.search<{
    window?: { from?: unknown; to?: unknown };
    notes?: string[];
  }>(
    {
      index: ACTIVITY_DATA_STREAM,
      size: MAX_WINDOWS,
      ignore_unavailable: true,
      allow_partial_search_results: false,
      track_total_hits: true,
      sort: [{ 'window.from': 'asc' }],
      _source: ['window', 'notes'],
      query: {
        bool: {
          filter: [
            { term: { space_id: spaceId } },
            { term: { step: 'generate' } },
            { term: { action: 'covered' } },
            { term: { strategy } },
            { range: { 'window.to': { gt: from } } },
            { range: { 'window.from': { lt: to } } },
          ],
        },
      },
    },
    { signal: abortSignal }
  );

  // A cut list would read covered minutes as unevaluated, so a truncated read fails.
  if (response.timed_out) {
    throw new Error('Covered minute search timed out');
  }
  const { total } = response.hits;
  const totalHits = typeof total === 'number' ? total : total?.value;
  if (totalHits !== undefined && totalHits > response.hits.hits.length) {
    throw new Error(
      `${totalHits} covered windows overlap the range and only ${response.hits.hits.length} were read`
    );
  }

  const minutes = new Set<number>();
  for (const { _source: source } of response.hits.hits) {
    // Older ticks marked truncated generation as covered and described the cap in their notes.
    if (
      source?.notes?.includes(
        `${strategy}: reading stopped at a cap, so the window is partly covered`
      )
    ) {
      continue;
    }
    const windowFrom = toEpoch(source?.window?.from);
    const windowTo = toEpoch(source?.window?.to);
    if (windowFrom === undefined || windowTo === undefined) {
      continue;
    }
    const start = Math.max(windowFrom, from);
    const end = Math.min(windowTo, to);
    for (let minute = Math.ceil(start / MINUTE_MS) * MINUTE_MS; minute < end; minute += MINUTE_MS) {
      minutes.add(minute);
    }
  }
  return [...minutes].sort((a, b) => a - b);
};

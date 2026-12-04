/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// TEMPORARY: a debugging view of `compareWithNormal` on the replayed cases needs the minutes a
// strategy evaluated, which the run will hand to the comparison itself (#2080). Until then they are
// read back from the activity log. Remove this file with compare_replayed_signals.ts.

import type { ElasticsearchClient } from '@kbn/core/server';
import { MINUTE_MS } from '../../../common/time';
import { ACTIVITY_DATA_STREAM } from '../../lib/activity/activity_data_stream';

/** Most runs one read takes: a window is minutes long, so this spans far more than the history. */
const MAX_WINDOWS = 500;

const toEpoch = (value: unknown): number | undefined => {
  if (typeof value === 'number') {
    return value;
  }
  const parsed = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? undefined : parsed;
};

/**
 * The minutes of `[from, to)` that a run of `strategy` covered, from the `generate` / `covered`
 * entries of the activity log, oldest first. A minute no run covered is left out: the strategy did
 * not evaluate it, so it is not a zero reading.
 */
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
  const response = await esClient.search<{ window?: { from?: unknown; to?: unknown } }>(
    {
      index: ACTIVITY_DATA_STREAM,
      size: MAX_WINDOWS,
      track_total_hits: true,
      sort: [{ 'window.from': 'asc' }],
      _source: ['window'],
      query: {
        bool: {
          filter: [
            { term: { space_id: spaceId } },
            { term: { step: 'generate' } },
            { term: { action: 'covered' } },
            { term: { strategy } },
            // A run whose window overlaps `[from, to)`.
            { range: { 'window.to': { gt: from } } },
            { range: { 'window.from': { lt: to } } },
          ],
        },
      },
    },
    { signal: abortSignal }
  );

  // A cut list would leave covered minutes out as if the strategy had not evaluated them, so a
  // read that did not get every window fails and the comparison for that signal shows no result.
  const { total } = response.hits;
  const totalHits = typeof total === 'number' ? total : total?.value;
  if (totalHits !== undefined && totalHits > response.hits.hits.length) {
    throw new Error(
      `${totalHits} covered windows overlap the range and only ${response.hits.hits.length} were read`
    );
  }

  const minutes = new Set<number>();
  for (const { _source: source } of response.hits.hits) {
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

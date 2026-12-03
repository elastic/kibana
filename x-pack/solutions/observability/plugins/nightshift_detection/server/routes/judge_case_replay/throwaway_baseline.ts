/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// TEMPORARY: a debugging view of `compareWithNormal` on the replayed cases, so the verdicts can be
// read in the inspector. #2080 wires the comparison into the run for real; remove this file and its
// call site then.

import type { BaselineComparisonResult } from '../../../common/baseline_comparison';
import type { DetectionSignal } from '../../../common/detection_signal';
import { compareWithNormal } from '../../lib/triage/baseline/compare_with_normal';
import { BASELINE_SETTINGS } from '../../lib/triage/baseline/constants';
import { getSeriesKey } from '../../lib/strategies/series_key';
import type { DetectionSignalStore } from '../../lib/signals/signal_store';

const MINUTE_MS = 60_000;

/**
 * Compares each signal with the last hour of its own series. Assumes the strategy evaluated every
 * minute of that hour, and that no event was open: the real wiring gets both from the run.
 * A failed read gives no result for that signal, so the page still loads.
 */
export const compareReplayedSignals = async ({
  signals,
  store,
  spaceId,
  abortSignal,
}: {
  signals: DetectionSignal[];
  store: DetectionSignalStore;
  spaceId: string;
  abortSignal?: AbortSignal;
}): Promise<Array<BaselineComparisonResult | undefined>> => {
  const results: Array<BaselineComparisonResult | undefined> = [];

  for (const signal of signals) {
    const { data } = signal;
    const to = data.bucket_start;
    const from = to - BASELINE_SETTINGS.history_buckets * MINUTE_MS;
    const series = { fingerprint: data.fingerprint, source_id: data.source_id };

    try {
      const history = await store.readHistory({
        spaceId,
        strategy: data.strategy,
        strategyVersion: data.strategy_version,
        series: [series],
        from,
        to,
        abortSignal,
      });
      results.push(
        compareWithNormal({
          signal: {
            bucket_start: data.bucket_start,
            value: data.value,
            unit: data.unit,
            status: signal.status,
            // Forced on so every signal shows a verdict: Known failures sets it to false because it
            // compares itself, which would make each one `not_compared`.
            compare_with_normal: true,
          },
          history: history.get(getSeriesKey(series)) ?? [],
          excludeWindows: [],
          evaluatedMinutes: Array.from(
            { length: BASELINE_SETTINGS.history_buckets },
            (_, index) => from + index * MINUTE_MS
          ),
          settings: BASELINE_SETTINGS,
        })
      );
    } catch (error) {
      results.push(undefined);
    }
  }

  return results;
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// TEMPORARY: a debugging view of `compareWithNormal` on the replayed cases, so the verdicts can be
// read in the inspector. #2080 wires the comparison into the run for real; remove this file and its
// call site then.

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { BaselineComparisonResult } from '../../../common/baseline_comparison';
import type { DetectionSignal } from '../../../common/detection_signal';
import { compareWithNormal } from '../../lib/triage/baseline/compare_with_normal';
import { BASELINE_SETTINGS } from '../../lib/triage/baseline/constants';
import { getUnitProfile } from '../../lib/triage/baseline/unit_profiles';
import { getSeriesKey } from '../../lib/strategies/series_key';
import type { DetectionSignalStore } from '../../lib/signals/signal_store';
import { MINUTE_MS } from '../../../common/time';
import { readCoveredMinutes } from './read_covered_minutes';

/**
 * Compares each signal with the last hour of its own series. Assumes no event was open: the real
 * wiring gets that, and the minutes the strategy evaluated, from the run. The signals are compared
 * concurrently and the results keep the order of `signals`. A failed read gives no result for that
 * signal and is logged at debug level, so the page still loads.
 */
export const compareReplayedSignals = async ({
  signals,
  store,
  esClient,
  spaceId,
  logger,
  abortSignal,
}: {
  signals: DetectionSignal[];
  store: DetectionSignalStore;
  /** Reads the activity log, which holds the minutes each strategy evaluated. */
  esClient: ElasticsearchClient;
  spaceId: string;
  logger: Logger;
  abortSignal?: AbortSignal;
}): Promise<Array<BaselineComparisonResult | undefined>> =>
  Promise.all(
    signals.map(async (signal) => {
      const { data } = signal;
      const to = data.bucket_start;
      const from = to - BASELINE_SETTINGS.history_buckets * MINUTE_MS;
      const series = { fingerprint: data.fingerprint, source_id: data.source_id };
      const { zero_fill: isZeroFill } = getUnitProfile(data.unit);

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

        return compareWithNormal({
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
          // A count unit fills a missing minute with zero, so only minutes the strategy really
          // evaluated may count: they are read back from the activity log, and without any the
          // series shows `warming_up`.
          evaluatedMinutes: isZeroFill
            ? await readCoveredMinutes({
                esClient,
                spaceId,
                strategy: data.strategy,
                from,
                to,
                abortSignal,
              })
            : Array.from(
                { length: BASELINE_SETTINGS.history_buckets },
                (_, index) => from + index * MINUTE_MS
              ),
          settings: BASELINE_SETTINGS,
        });
      } catch (error) {
        logger.debug(
          `Could not compare the signal "${data.fingerprint}" of ${data.strategy} with its normal: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        return undefined;
      }
    })
  );

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { DetectionSignal } from '../../../../common/detection_signal';
import { MINUTE_MS } from '../../../../common/time';
import type { DetectionSignalStore } from '../../signals/signal_store';
import { getSeriesKey } from '../../strategies/series_key';
import type { compareWithNormal } from './compare_with_normal';
import { BASELINE_SETTINGS } from './constants';
import { getUnitProfile } from './unit_profiles';
import { readCoveredMinutes } from './read_covered_minutes';

/** Reads the prior readings and evaluated minutes for one signal's series. */
export async function readBaselineInputs({
  signal,
  store,
  esClient,
  spaceId,
  abortSignal,
  coveredWindow,
}: {
  signal: DetectionSignal;
  store: DetectionSignalStore;
  esClient: ElasticsearchClient;
  spaceId: string;
  abortSignal?: AbortSignal;
  coveredWindow?: { from: number; to: number };
}): Promise<Pick<Parameters<typeof compareWithNormal>[0], 'history' | 'evaluatedMinutes'>> {
  const { data } = signal;
  const to = data.bucket_start;
  const from = to - BASELINE_SETTINGS.history_buckets * MINUTE_MS;
  const series = { fingerprint: data.fingerprint, source_id: data.source_id };
  const history = await store.readHistory({
    spaceId,
    strategy: data.strategy,
    strategyVersion: data.strategy_version,
    series: [series],
    from,
    to,
    abortSignal,
  });

  // Only minutes the strategy evaluated can fill a gap with zero.
  const covered = coveredWindow
    ? Array.from(
        {
          length: Math.max(
            0,
            Math.ceil(
              (Math.min(to, coveredWindow.to) - Math.max(from, coveredWindow.from)) / MINUTE_MS
            )
          ),
        },
        (_, index) => Math.max(from, coveredWindow.from) + index * MINUTE_MS
      )
    : [];
  const evaluatedMinutes = getUnitProfile(data.unit).zero_fill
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
      );
  return {
    history: history.get(getSeriesKey(series)) ?? [],
    evaluatedMinutes: [...new Set([...evaluatedMinutes, ...covered])],
  };
}

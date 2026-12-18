/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { createTestServers } from '@kbn/core-test-helpers-kbn-server';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { collectSeriesChecks, flattenStats } from '../../test/fixtures_support/metrics/stats_paths';
import { replayRecordedMetrics } from '../../test/fixtures_support/replay_metrics';
import type { ReplayedMetrics } from '../../test/fixtures_support/replay_metrics';
import { UnitStatsClient } from '../lib/unit_stats/client';

type UnitStats = Awaited<ReturnType<UnitStatsClient['getStats']>>;

export interface ReplayedUnitStats {
  replayed: ReplayedMetrics;
  stats: UnitStats;
  /** One `path: value` entry per leaf of the stats, series buckets included. */
  flatStats: Record<string, unknown>;
  stop: () => Promise<void>;
}

/**
 * Starts a test Elasticsearch, replays a recording into it and runs the real stats client over
 * the recorded window.
 */
export const replayUnitStats = async (recording: string): Promise<ReplayedUnitStats> => {
  // Stats need no machine learning, and its native controller can fail to start on a laptop.
  const { startES } = createTestServers({
    adjustTimeout: jest.setTimeout,
    settings: { es: { esArgs: ['xpack.ml.enabled=false'] } },
  });
  const elasticsearch = await startES();
  const esClient: ElasticsearchClient = elasticsearch.es.getClient();

  const replayed = await replayRecordedMetrics({ esClient, recording });
  const stats = await new UnitStatsClient({
    esClient,
    logger: loggingSystemMock.createLogger(),
  }).getStats({
    unitId: replayed.unitId,
    unit: replayed.unit,
    request: { filter: { time_range: replayed.window } },
  });

  return {
    replayed,
    stats,
    flatStats: flattenStats(stats.components),
    stop: async () => {
      await replayed.remove();
      await elasticsearch.stop().catch(() => undefined);
    },
  };
};

/** Paths of every rate, total or series bucket below zero. */
export const negativeValuePaths = (flatStats: Record<string, unknown>): string[] =>
  Object.entries(flatStats)
    .filter(([path, value]) => path.endsWith('.value') && typeof value === 'number' && value < 0)
    .map(([path]) => path);

/** Paths of every percentage outside 0 to 100. */
export const outOfRangePercentagePaths = (flatStats: Record<string, unknown>): string[] =>
  Object.entries(flatStats)
    .filter(([path]) => path.endsWith('.percentage.value'))
    .filter(([, value]) => typeof value === 'number' && (value < 0 || value > 100))
    .map(([path]) => path);

/** One sentence per series whose buckets do not add up to its total, or are off the bucket grid. */
export const seriesProblems = (stats: UnitStats): string[] =>
  collectSeriesChecks(stats.components).flatMap((series) => [
    ...(series.sum === series.total
      ? []
      : [`${series.path}: buckets add up to ${series.sum}, the total is ${series.total}`]),
    ...(series.starts.every((start) => start % series.bucketMs === 0)
      ? []
      : [`${series.path}: a bucket does not start on the ${series.bucketMs} ms grid`]),
  ]);

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { StreamsUnit } from '@kbn/streams-schema';
import { createTestServers } from '@kbn/core-test-helpers-kbn-server';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { collectSeriesChecks, flattenStats } from '../../test/fixtures_support/metrics/stats_paths';
import { replayRecordedMetrics } from '../../test/fixtures_support/replay_metrics';
import type { ReplayedMetrics } from '../../test/fixtures_support/replay_metrics';
import { UnitStatsClient } from '../lib/unit_stats/client';

type UnitStats = Awaited<ReturnType<UnitStatsClient['getStats']>>;

/** A stats request without its window. `getStats` always asks for the recorded window. */
export type StatsRequestWithoutWindow = Omit<StreamsUnit.StatsRequest, 'filter'>;

export interface ReplayedUnitStats {
  replayed: ReplayedMetrics;
  /** The answer to a request with no options, for the recorded window. */
  stats: UnitStats;
  /** Asks the real stats client for the recorded window, with the components and include options given. */
  getStats: (
    request?: StatsRequestWithoutWindow,
    timeRange?: { start: string; end: string }
  ) => Promise<UnitStats>;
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
  const client = new UnitStatsClient({ esClient, logger: loggingSystemMock.createLogger() });
  const getStats = (
    request: StatsRequestWithoutWindow = {},
    timeRange: { start: string; end: string } = replayed.window
  ): Promise<UnitStats> =>
    client.getStats({
      unitId: replayed.unitId,
      unit: replayed.unit,
      request: { ...request, filter: { time_range: timeRange } },
    });
  const stats = await getStats();

  return {
    replayed,
    stats,
    getStats,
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

type UnitStatsComponents = UnitStats['components'];

/** The delivery series of a destination, when the request asked for it. */
export const deliverySeriesOf = (
  components: UnitStatsComponents,
  destinationId: string
): StreamsUnit.StatsDeliverySeries | undefined =>
  components.destinations[destinationId]?.events.delivery?.series;

/** The requests series of a source, when the request asked for it. */
export const requestsSeriesOf = (
  components: UnitStatsComponents,
  sourceId: string
): StreamsUnit.StatsSourceRequestSeries | undefined =>
  components.sources[sourceId]?.requests?.series;

type CountedSeries = StreamsUnit.StatsDeliverySeries | StreamsUnit.StatsSourceRequestSeries;

/**
 * One sentence per bucket that breaks what a delivery or requests series promises: buckets in
 * order, on the bucket grid, with `failed` within `total` and the classes within `failed`. The
 * schema documents the last two for deliveries as `authentication + authorization <= failed <= total`.
 */
export const seriesPointProblems = (name: string, series: CountedSeries): string[] =>
  series.points.flatMap((point, index) => {
    const startMs = Date.parse(point.start);
    const previous = series.points[index - 1];
    return [
      ...(startMs % series.bucket_ms === 0 ? [] : [`${name} ${point.start}: off the bucket grid`]),
      ...(previous === undefined || Date.parse(previous.start) < startMs
        ? []
        : [`${name} ${point.start}: not after the bucket before it`]),
      ...(point.failed <= point.total ? [] : [`${name} ${point.start}: failed is above total`]),
      ...(point.authentication + point.authorization <= point.failed
        ? []
        : [`${name} ${point.start}: the classes are above failed`]),
    ];
  });

/** Every delivery and requests series in an answer, named `destination <id>` or `source <id>`. */
export const allSeriesOf = (components: UnitStatsComponents): Record<string, CountedSeries> =>
  Object.fromEntries([
    ...Object.keys(components.destinations).flatMap((id) => {
      const series = deliverySeriesOf(components, id);
      return series ? [[`destination ${id}`, series] as const] : [];
    }),
    ...Object.keys(components.sources).flatMap((id) => {
      const series = requestsSeriesOf(components, id);
      return series ? [[`source ${id}`, series] as const] : [];
    }),
  ]);

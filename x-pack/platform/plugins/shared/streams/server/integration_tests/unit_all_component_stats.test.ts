/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readdirSync } from 'fs';
import type { ElasticsearchClient } from '@kbn/core/server';
import { createTestServers } from '@kbn/core-test-helpers-kbn-server';
import type { TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { RECORDINGS_DIR } from '../../test/fixtures_support/distributor/load_recording';
import { collectSeriesChecks, flattenStats } from '../../test/fixtures_support/metrics/stats_paths';
import { replayRecordedMetrics } from '../../test/fixtures_support/replay_metrics';
import type { ReplayedMetrics } from '../../test/fixtures_support/replay_metrics';
import { UnitStatsClient } from '../lib/unit_stats/client';

/**
 * Items that each destination received, summed by hand from the recorded documents: the
 * `streams.destination.items` of the documents with outcome `success`, grouped by
 * `scope.attributes.streams.destination.id`. They come from the raw metrics, not from the stats
 * code, so they check the recording and the stats against each other.
 */
const VERIFIED_DESTINATION_ITEMS: Record<string, Record<string, number>> = {
  demo_run: { 'es-prod': 855, 'es-dev': 855 },
};

/**
 * A unit where every component reports: the real stats client runs over the metrics of each
 * recording, and the answer is checked three ways.
 */
describe.each(readdirSync(RECORDINGS_DIR))(
  'A unit with all components, recording %s',
  (recording) => {
    let elasticsearch: TestElasticsearchUtils;
    let replayed: ReplayedMetrics;
    let stats: Awaited<ReturnType<UnitStatsClient['getStats']>>;
    let flatStats: Record<string, unknown>;

    beforeAll(async () => {
      // Stats need no machine learning, and its native controller can fail to start on a laptop.
      const { startES } = createTestServers({
        adjustTimeout: jest.setTimeout,
        settings: { es: { esArgs: ['xpack.ml.enabled=false'] } },
      });
      elasticsearch = await startES();
      const esClient: ElasticsearchClient = elasticsearch.es.getClient();

      replayed = await replayRecordedMetrics({ esClient, recording });
      stats = await new UnitStatsClient({
        esClient,
        logger: loggingSystemMock.createLogger(),
      }).getStats({
        unitId: replayed.unitId,
        unit: replayed.unit,
        request: { filter: { time_range: replayed.window } },
      });
      flatStats = flattenStats(stats.components);
    });

    afterAll(async () => {
      await replayed?.remove();
      await elasticsearch?.stop().catch(() => undefined);
    });

    describe('against the stats of the real stack', () => {
      it('matches every value and every series bucket', () => {
        // Flattened, so a failure lists only the paths that differ.
        expect(flatStats).toStrictEqual(flattenStats(replayed.expectedStats.components));
      });
    });

    describe('against numbers that were checked by hand', () => {
      it('counts the items that each destination received', () => {
        const verified = VERIFIED_DESTINATION_ITEMS[recording] ?? {};

        expect(
          Object.fromEntries(
            Object.keys(verified).map((id) => [
              id,
              flatStats[`destinations.${id}.events.incoming.total.value`],
            ])
          )
        ).toStrictEqual(verified);
      });
    });

    describe('against rules that hold for any recording', () => {
      it('gives a positive latency to every destination that received items', () => {
        const destinationIds = Object.keys(stats.components.destinations);
        const withoutLatency = destinationIds.filter((id) => {
          const received = Number(flatStats[`destinations.${id}.events.incoming.total.value`]);
          const latency = Number(flatStats[`destinations.${id}.latency.average.value`]);
          return received > 0 && !(latency > 0);
        });

        expect(withoutLatency).toStrictEqual([]);
      });

      it('keeps every rate, total and series bucket at zero or above', () => {
        const negative = Object.entries(flatStats)
          .filter(
            ([path, value]) => path.endsWith('.value') && typeof value === 'number' && value < 0
          )
          .map(([path]) => path);

        expect(negative).toStrictEqual([]);
      });

      it('keeps every percentage between 0 and 100', () => {
        const outOfRange = Object.entries(flatStats)
          .filter(([path]) => path.endsWith('.percentage.value'))
          .filter(([, value]) => typeof value === 'number' && (value < 0 || value > 100))
          .map(([path]) => path);

        expect(outOfRange).toStrictEqual([]);
      });

      it('adds up the buckets of every series to its total, on the bucket grid', () => {
        const problems = collectSeriesChecks(stats.components).flatMap((series) => [
          ...(series.sum === series.total
            ? []
            : [`${series.path}: buckets add up to ${series.sum}, the total is ${series.total}`]),
          ...(series.starts.every((start) => start % series.bucketMs === 0)
            ? []
            : [`${series.path}: a bucket does not start on the ${series.bucketMs} ms grid`]),
        ]);

        expect(problems).toStrictEqual([]);
      });
    });
  }
);

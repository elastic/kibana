/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { flattenStats } from '../../test/fixtures_support/metrics/stats_paths';
import {
  negativeValuePaths,
  outOfRangePercentagePaths,
  replayUnitStats,
  seriesProblems,
} from './replay_unit_stats';
import type { ReplayedUnitStats } from './replay_unit_stats';

const RECORDING = 'all_components_successful_traffic';

/**
 * Items that each destination received, summed by hand from the recorded documents: the
 * `streams.destination.items` of the documents with outcome `success`, grouped by
 * `scope.attributes.streams.destination.id`. They come from the raw metrics, not from the stats
 * code, so they check the recording and the stats against each other.
 */
const VERIFIED_DESTINATION_ITEMS: Record<string, number> = { 'es-prod': 855, 'es-dev': 855 };

describe('A unit with all components and only successful traffic', () => {
  let run: ReplayedUnitStats;

  beforeAll(async () => {
    run = await replayUnitStats(RECORDING);
  });

  afterAll(async () => {
    await run?.stop();
  });

  describe('against the stats of the real stack', () => {
    it('matches every value and every series bucket', () => {
      // Flattened, so a failure lists only the paths that differ.
      expect(run.flatStats).toStrictEqual(flattenStats(run.replayed.expectedStats.components));
    });
  });

  describe('against numbers that were checked by hand', () => {
    it('counts the items that each destination received', () => {
      expect(
        Object.fromEntries(
          Object.keys(VERIFIED_DESTINATION_ITEMS).map((id) => [
            id,
            run.flatStats[`destinations.${id}.events.incoming.total.value`],
          ])
        )
      ).toStrictEqual(VERIFIED_DESTINATION_ITEMS);
    });

    it('reports no failure anywhere', () => {
      const failurePercentages = Object.entries(run.flatStats).filter(
        ([path]) => path.includes('.failed') && path.endsWith('.percentage.value')
      );

      expect(failurePercentages.filter(([, value]) => value !== 0)).toStrictEqual([]);
    });

    it('gives a positive latency to every destination that received items', () => {
      const withoutLatency = Object.keys(VERIFIED_DESTINATION_ITEMS).filter(
        (id) => !(Number(run.flatStats[`destinations.${id}.latency.average.value`]) > 0)
      );

      expect(withoutLatency).toStrictEqual([]);
    });
  });

  describe('against rules that hold for any recording', () => {
    it('keeps every rate, total and series bucket at zero or above', () => {
      expect(negativeValuePaths(run.flatStats)).toStrictEqual([]);
    });

    it('keeps every percentage between 0 and 100', () => {
      expect(outOfRangePercentagePaths(run.flatStats)).toStrictEqual([]);
    });

    it('adds up the buckets of every series to its total, on the bucket grid', () => {
      expect(seriesProblems(run.stats)).toStrictEqual([]);
    });
  });
});

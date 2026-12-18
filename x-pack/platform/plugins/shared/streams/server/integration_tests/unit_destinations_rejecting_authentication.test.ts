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

const RECORDING = 'destinations_rejecting_authentication';

/**
 * Summed by hand from the recorded documents: the `streams.destination.items` per destination id
 * and outcome. The shared API key was invalidated partway through the run, so each destination
 * delivered items first (outcome `success`, status 200) and then had every item rejected (outcome
 * `failed_client`, status 401).
 */
const VERIFIED = {
  'es-prod': { delivered: 405, rejected: 780 },
  'es-dev': { delivered: 405, rejected: 760 },
};

const destinationIds = Object.keys(VERIFIED) as Array<keyof typeof VERIFIED>;

describe('A unit whose destinations reject their API key', () => {
  let run: ReplayedUnitStats;

  beforeAll(async () => {
    run = await replayUnitStats(RECORDING);
  });

  afterAll(async () => {
    await run?.stop();
  });

  describe('against the stats of the real stack', () => {
    it('matches every value and every series bucket', () => {
      expect(run.flatStats).toStrictEqual(flattenStats(run.replayed.expectedStats.components));
    });
  });

  describe('against numbers that were checked by hand', () => {
    it.each(destinationIds)('counts delivered plus rejected items of %s as incoming', (id) => {
      const { delivered, rejected } = VERIFIED[id];

      expect(run.flatStats[`destinations.${id}.events.incoming.total.value`]).toBe(
        delivered + rejected
      );
    });

    it.each(destinationIds)('reports the share of items of %s that were rejected', (id) => {
      const { delivered, rejected } = VERIFIED[id];

      expect(run.flatStats[`destinations.${id}.events.failed.percentage.value`]).toBeCloseTo(
        (rejected / (delivered + rejected)) * 100,
        6
      );
    });

    it.each(destinationIds)('classes every rejected item of %s as authentication', (id) => {
      expect([
        run.flatStats[`destinations.${id}.events.failed.authentication.percentage.value`],
        run.flatStats[`destinations.${id}.events.failed.authorization.percentage.value`],
      ]).toStrictEqual([run.flatStats[`destinations.${id}.events.failed.percentage.value`], 0]);
    });

    it('does not blame the source', () => {
      expect(run.flatStats['sources.input.requests.failed.percentage.value']).toBe(0);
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

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { flattenStats } from '../../test/fixtures_support/metrics/stats_paths';
import { componentsWithAllIncludes } from '../../test/fixtures_support/stats_requests';
import {
  allSeriesOf,
  deliverySeriesOf,
  negativeValuePaths,
  outOfRangePercentagePaths,
  replayUnitStats,
  requestsSeriesOf,
  seriesPointProblems,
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

  describe('with the include options', () => {
    it('matches the answer of the real stack to a request with every option', async () => {
      const { components } = await run.getStats({
        components: componentsWithAllIncludes(run.replayed.unit),
      });

      expect(flattenStats(components)).toStrictEqual(
        flattenStats(run.replayed.expectedStatsWithIncludes.components)
      );
    });

    it('adds the delivery series only to the destination that asks for it', async () => {
      const { components } = await run.getStats({
        components: [
          { kind: 'destination', id: 'es-dev', include: { delivery_series: true } },
          { kind: 'destination', id: 'es-prod' },
        ],
      });

      expect([
        deliverySeriesOf(components, 'es-dev') !== undefined,
        deliverySeriesOf(components, 'es-prod'),
        requestsSeriesOf(components, 'input'),
      ]).toStrictEqual([true, undefined, undefined]);
    });

    it.each(destinationIds)('shows %s healthy first, then rejecting every item', async (id) => {
      const { components } = await run.getStats({
        components: componentsWithAllIncludes(run.replayed.unit),
      });
      const points = deliverySeriesOf(components, id)?.points ?? [];
      const firstFailing = points.findIndex(({ failed }) => failed > 0);
      const last = points[points.length - 1];

      expect(points[0]).toMatchObject({ failed: 0 });
      expect(firstFailing).toBeGreaterThan(0);
      // Once a bucket fails, no later bucket is fully healthy again.
      expect(points.slice(firstFailing).filter(({ failed }) => failed === 0)).toStrictEqual([]);
      // The last bucket rejects every item, and all of them for authentication.
      expect(last.failed).toBe(last.total);
      expect(last.authentication).toBe(last.failed);
    });

    it.each(destinationIds)('adds up the buckets of %s to its incoming total', async (id) => {
      const { components } = await run.getStats({
        components: componentsWithAllIncludes(run.replayed.unit),
      });
      const points = deliverySeriesOf(components, id)?.points ?? [];

      expect(points.reduce((sum, { total }) => sum + total, 0)).toBe(
        run.flatStats[`destinations.${id}.events.incoming.total.value`]
      );
    });

    it('keeps every bucket of every series consistent', async () => {
      const { components } = await run.getStats({
        components: componentsWithAllIncludes(run.replayed.unit),
      });
      const series = allSeriesOf(components);

      expect(Object.keys(series).sort()).toStrictEqual([
        'destination es-dev',
        'destination es-prod',
        'source input',
      ]);
      expect(
        Object.entries(series).flatMap(([name, one]) => seriesPointProblems(name, one))
      ).toStrictEqual([]);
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

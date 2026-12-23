/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { componentsWithAllIncludes, flattenStats } from '@kbn/streams-recordings';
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

const RECORDING = 'source_rejecting_unknown_api_keys';

/**
 * Summed by hand from the recorded documents. Source requests are the `streams.source.requests`
 * documents grouped by `status_code`: 23 with 200 and 4 with 401. Destination items are the
 * `streams.destination.items` documents with outcome `success`, grouped by destination id.
 */
const VERIFIED = {
  sourceRequests: 23 + 4,
  sourceFailedRequests: 4,
  destinationItems: { 'es-production': 567, 'es-staging': 103 },
};

describe('A unit whose source rejects requests with an unknown API key', () => {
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

    it('adds the requests series only to the source that asks for it', async () => {
      const withSeries = await run.getStats({
        components: [
          { kind: 'source', id: 'shop-logs', include: { requests_series: true } },
          { kind: 'destination', id: 'es-staging' },
        ],
      });
      const withoutSeries = await run.getStats({
        components: [{ kind: 'source', id: 'shop-logs' }],
      });

      expect([
        requestsSeriesOf(withSeries.components, 'shop-logs') !== undefined,
        deliverySeriesOf(withSeries.components, 'es-staging'),
        requestsSeriesOf(withoutSeries.components, 'shop-logs'),
      ]).toStrictEqual([true, undefined, undefined]);
    });

    it('classes every failed request of every bucket as authentication', async () => {
      const { components } = await run.getStats({
        components: componentsWithAllIncludes(run.replayed.unit),
      });
      const points = requestsSeriesOf(components, 'shop-logs')?.points ?? [];

      expect(points.length).toBeGreaterThan(0);
      expect(
        points
          .filter(
            ({ failed, authentication, authorization, throttled }) =>
              authentication !== failed || authorization + throttled !== 0
          )
          .map(({ start }) => start)
      ).toStrictEqual([]);
    });

    it('adds up the failed requests of the buckets to the ones counted by hand', async () => {
      const { components } = await run.getStats({
        components: componentsWithAllIncludes(run.replayed.unit),
      });
      const points = requestsSeriesOf(components, 'shop-logs')?.points ?? [];

      expect([
        points.reduce((sum, { failed }) => sum + failed, 0),
        points.reduce((sum, { total }) => sum + total, 0),
      ]).toStrictEqual([VERIFIED.sourceFailedRequests, VERIFIED.sourceRequests]);
    });

    it('shows no failure in any bucket of the destinations', async () => {
      const { components } = await run.getStats({
        components: componentsWithAllIncludes(run.replayed.unit),
      });
      const series = allSeriesOf(components);

      expect(Object.keys(series).sort()).toStrictEqual([
        'destination es-production',
        'destination es-staging',
        'source shop-logs',
      ]);
      expect(
        Object.entries(series)
          .filter(([name]) => name.startsWith('destination'))
          .flatMap(([name, { points }]) =>
            points.filter(({ failed }) => failed !== 0).map(({ start }) => `${name} ${start}`)
          )
      ).toStrictEqual([]);
    });

    it('keeps every bucket of every series consistent', async () => {
      const { components } = await run.getStats({
        components: componentsWithAllIncludes(run.replayed.unit),
      });

      expect(
        Object.entries(allSeriesOf(components)).flatMap(([name, series]) =>
          seriesPointProblems(name, series)
        )
      ).toStrictEqual([]);
    });
  });

  describe('against numbers that were checked by hand', () => {
    it('reports the share of source requests that failed', () => {
      const percentage = run.flatStats['sources.shop-logs.requests.failed.percentage.value'];

      expect(percentage).toBeCloseTo(
        (VERIFIED.sourceFailedRequests / VERIFIED.sourceRequests) * 100,
        6
      );
    });

    it('blames every failed request on status 401', () => {
      expect(run.stats.components.sources['shop-logs'].requests?.failed?.breakdown).toMatchObject([
        { status_code: 401 },
      ]);
    });

    it('counts every failed request as authentication, and none as authorization or throttling', () => {
      const classified = [
        'sources.shop-logs.requests.failed.authentication.percentage.value',
        'sources.shop-logs.requests.failed.authorization.percentage.value',
        'sources.shop-logs.requests.failed.throttled.percentage.value',
      ].map((path) => run.flatStats[path]);

      expect(classified).toStrictEqual([
        run.flatStats['sources.shop-logs.requests.failed.percentage.value'],
        0,
        0,
      ]);
    });

    it('keeps the destinations healthy and counts their items', () => {
      expect(
        Object.fromEntries(
          Object.keys(VERIFIED.destinationItems).flatMap((id) => [
            [id, run.flatStats[`destinations.${id}.events.incoming.total.value`]],
            [`${id} failed`, run.flatStats[`destinations.${id}.events.failed.percentage.value`]],
          ])
        )
      ).toStrictEqual({
        'es-production': VERIFIED.destinationItems['es-production'],
        'es-production failed': 0,
        'es-staging': VERIFIED.destinationItems['es-staging'],
        'es-staging failed': 0,
      });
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

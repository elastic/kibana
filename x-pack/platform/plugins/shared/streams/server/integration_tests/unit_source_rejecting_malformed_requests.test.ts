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

const RECORDING = 'source_rejecting_malformed_requests';

/**
 * Summed by hand from the recorded documents. Source requests are the `streams.source.requests`
 * documents grouped by `status_code`: 162 with 200 and 54 with 400. Destination items are the
 * `streams.destination.items` documents with outcome `success`, grouped by destination id.
 */
const VERIFIED = {
  sourceRequests: 162 + 54,
  sourceFailedRequests: 54,
  destinationItems: { 'es-prod': 735, 'es-dev': 745 },
};

describe('A unit whose source rejects malformed requests', () => {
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
          { kind: 'source', id: 'input', include: { requests_series: true } },
          { kind: 'destination', id: 'es-dev' },
        ],
      });
      const withoutSeries = await run.getStats({
        components: [{ kind: 'source', id: 'input' }],
      });

      expect([
        requestsSeriesOf(withSeries.components, 'input') !== undefined,
        deliverySeriesOf(withSeries.components, 'es-dev'),
        requestsSeriesOf(withoutSeries.components, 'input'),
      ]).toStrictEqual([true, undefined, undefined]);
    });

    it('fails some, and never all, of the requests of every bucket, and none for authentication', async () => {
      const { components } = await run.getStats({
        components: componentsWithAllIncludes(run.replayed.unit),
      });
      const points = requestsSeriesOf(components, 'input')?.points ?? [];

      expect(points.length).toBeGreaterThan(0);
      expect(
        points
          .filter(
            ({ failed, total, authentication, authorization, throttled }) =>
              !(failed > 0 && failed < total) || authentication + authorization + throttled !== 0
          )
          .map(({ start }) => start)
      ).toStrictEqual([]);
    });

    it('shows no failure in any bucket of the destinations', async () => {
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
      const percentage = run.flatStats['sources.input.requests.failed.percentage.value'];

      expect(percentage).toBeCloseTo(
        (VERIFIED.sourceFailedRequests / VERIFIED.sourceRequests) * 100,
        6
      );
    });

    it('blames every failed request on status 400', () => {
      expect(run.stats.components.sources.input.requests?.failed?.breakdown).toMatchObject([
        { status_code: 400 },
      ]);
    });

    it('does not count the 400s as authentication, authorization or throttling failures', () => {
      const classified = [
        'sources.input.requests.failed.authentication.percentage.value',
        'sources.input.requests.failed.authorization.percentage.value',
        'sources.input.requests.failed.throttled.percentage.value',
      ].map((path) => run.flatStats[path]);

      expect(classified).toStrictEqual([0, 0, 0]);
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
        'es-prod': VERIFIED.destinationItems['es-prod'],
        'es-prod failed': 0,
        'es-dev': VERIFIED.destinationItems['es-dev'],
        'es-dev failed': 0,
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

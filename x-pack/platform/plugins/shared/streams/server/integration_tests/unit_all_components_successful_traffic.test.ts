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
          { kind: 'source', id: 'input' },
        ],
      });

      expect([
        deliverySeriesOf(components, 'es-dev') !== undefined,
        deliverySeriesOf(components, 'es-prod'),
        requestsSeriesOf(components, 'input'),
      ]).toStrictEqual([true, undefined, undefined]);
    });

    it('shows no failure in any bucket of any series', async () => {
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
        Object.entries(series).flatMap(([name, { points }]) =>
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

  describe('with another window', () => {
    const incoming = (components: { destinations: Record<string, unknown> }, id: string) =>
      flattenStats(components)[`destinations.${id}.events.incoming.total.value`];

    it('counts fewer items in the second half of the window than in all of it', async () => {
      const { start, end } = run.replayed.window;
      const middle = new Date((Date.parse(start) + Date.parse(end)) / 2).toISOString();

      const half = await run.getStats({}, { start: middle, end });

      expect(Number(incoming(half.components, 'es-prod'))).toBeGreaterThan(0);
      expect(Number(incoming(half.components, 'es-prod'))).toBeLessThan(
        Number(incoming(run.stats.components, 'es-prod'))
      );
    });

    it('reports no data for a window before the recording', async () => {
      const { start } = run.replayed.window;
      const before = {
        start: new Date(Date.parse(start) - 3_600_000).toISOString(),
        end: new Date(Date.parse(start) - 1_800_000).toISOString(),
      };

      const empty = await run.getStats({}, before);

      expect(incoming(empty.components, 'es-prod')).toBeNull();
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

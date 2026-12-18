/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { collectSeriesChecks, flattenStats, shiftSeriesStarts } from './stats_paths';

const incoming = {
  total: { value: 30, unit: '{item}' },
  series: {
    bucket_ms: 10000,
    points: [
      { start: '2026-12-18T15:20:00.000Z', value: 10 },
      { start: '2026-12-18T15:20:10.000Z', value: 20 },
    ],
  },
};

describe('flattenStats', () => {
  it('names every value and every series bucket by its path', () => {
    expect(
      flattenStats({
        destinations: {
          'es-prod': { latency: { average: { value: null } }, events: { incoming } },
        },
        processors: { p: { instances: [{ pipeline_id: 'main' }] } },
      })
    ).toStrictEqual({
      'destinations.es-prod.latency.average.value': null,
      'destinations.es-prod.events.incoming.total.value': 30,
      'destinations.es-prod.events.incoming.total.unit': '{item}',
      'destinations.es-prod.events.incoming.series.bucket_ms': 10000,
      'destinations.es-prod.events.incoming.series.points.0.start': '2026-12-18T15:20:00.000Z',
      'destinations.es-prod.events.incoming.series.points.0.value': 10,
      'destinations.es-prod.events.incoming.series.points.1.start': '2026-12-18T15:20:10.000Z',
      'destinations.es-prod.events.incoming.series.points.1.value': 20,
      'processors.p.instances.0.pipeline_id': 'main',
    });
  });
});

describe('collectSeriesChecks', () => {
  it('reads the total, the sum and the bucket starts of a series', () => {
    expect(collectSeriesChecks({ destinations: { 'es-prod': { events: { incoming } } } })).toEqual([
      {
        path: 'destinations.es-prod.events.incoming',
        total: 30,
        sum: 30,
        bucketMs: 10000,
        starts: [Date.parse('2026-12-18T15:20:00.000Z'), Date.parse('2026-12-18T15:20:10.000Z')],
      },
    ]);
  });

  it('ignores a series without a total', () => {
    expect(collectSeriesChecks({ a: { series: incoming.series } })).toStrictEqual([]);
  });
});

describe('shiftSeriesStarts', () => {
  it('moves every bucket start and nothing else', () => {
    expect(shiftSeriesStarts({ incoming }, 3_600_000)).toStrictEqual({
      incoming: {
        total: { value: 30, unit: '{item}' },
        series: {
          bucket_ms: 10000,
          points: [
            { start: '2026-12-18T16:20:00.000Z', value: 10 },
            { start: '2026-12-18T16:20:10.000Z', value: 20 },
          ],
        },
      },
    });
  });
});

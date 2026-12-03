/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { resolveInstantMs, zonedBucketStarts } from './time';

const HOUR = 3_600_000;
const iso = (ms: number[]) => ms.map((at) => new Date(at).toISOString());

describe('resolveInstantMs', () => {
  const now = Date.parse('2026-12-03T03:30:00Z');

  it('rounds date math in the zone, as Kibana does in the browser’s', () => {
    expect(new Date(resolveInstantMs('now/d', now)!).toISOString()).toBe(
      '2026-12-03T00:00:00.000Z'
    );
    // 22:30 on Dec 2 in New York.
    expect(new Date(resolveInstantMs('now/d', now, 'America/New_York')!).toISOString()).toBe(
      '2026-12-02T05:00:00.000Z'
    );
    expect(new Date(resolveInstantMs('now-1d/M', now, 'America/New_York')!).toISOString()).toBe(
      '2026-12-01T05:00:00.000Z'
    );
  });
});

describe('zonedBucketStarts', () => {
  // The keys ES|QL's `BUCKET` returns with `time_zone: America/New_York` across the end of daylight time.
  it('aligns buckets on the zone’s wall clock, across a DST change', () => {
    const from = Date.parse('2026-10-31T19:00:00Z');
    const to = Date.parse('2026-11-01T14:00:00Z');
    expect(iso(zonedBucketStarts(from, to, 3 * HOUR, 'America/New_York'))).toEqual([
      '2026-10-31T19:00:00.000Z',
      '2026-10-31T22:00:00.000Z',
      '2026-11-01T01:00:00.000Z',
      '2026-11-01T04:00:00.000Z',
      '2026-11-01T08:00:00.000Z',
      '2026-11-01T11:00:00.000Z',
    ]);
    expect(
      iso(
        zonedBucketStarts(
          Date.parse('2026-10-31T20:00:00Z'),
          Date.parse('2026-11-02T06:00:00Z'),
          24 * HOUR,
          'America/New_York'
        )
      )
    ).toEqual(['2026-10-31T04:00:00.000Z', '2026-11-01T04:00:00.000Z', '2026-11-02T05:00:00.000Z']);
  });

  it('aligns to the epoch in UTC', () => {
    expect(
      iso(
        zonedBucketStarts(
          Date.parse('2026-11-26T01:00:00Z'),
          Date.parse('2026-11-26T07:00:00Z'),
          3 * HOUR,
          'UTC'
        )
      )
    ).toEqual(['2026-11-26T00:00:00.000Z', '2026-11-26T03:00:00.000Z', '2026-11-26T06:00:00.000Z']);
  });
});

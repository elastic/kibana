/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tableOf } from '../../../test_utils/esql_client';
import { toHistoryDigest, toSeriesDigest } from './series_digest';

describe('toSeriesDigest', () => {
  it('digests every bucket, whatever order they came in', () => {
    const table = tableOf(
      [
        ['bucket', 'date'],
        ['errors', 'long'],
      ],
      ['2026-12-01T10:02:00.000Z', 0],
      ['2026-12-01T10:00:00.000Z', 5],
      ['2026-12-01T10:03:00.000Z', 1],
      ['2026-12-01T10:01:00.000Z', 90]
    );

    expect(toSeriesDigest(table)).toEqual({
      digest: {
        buckets: 4,
        total: 96,
        peak: { period: '2026-12-01T10:01:00.000Z', matches: 90 },
        first_non_zero: '2026-12-01T10:00:00.000Z',
        last_non_zero: '2026-12-01T10:03:00.000Z',
      },
      window_end: '2026-12-01T10:04:00.000Z',
    });
  });

  it('reads the window end and the matches since the split from the buckets, empty ones included', () => {
    const table = tableOf(
      [
        ['bucket', 'date'],
        ['errors', 'long'],
      ],
      ['2026-12-01T10:00:00.000Z', 1],
      ['2026-12-01T10:01:00.000Z', 0],
      ['2026-12-01T10:02:00.000Z', 30],
      ['2026-12-01T10:03:00.000Z', 40],
      ['2026-12-01T10:04:00.000Z', 0]
    );

    const result = toSeriesDigest(table, '2026-12-01T10:02:00.000Z');
    expect(result).toMatchObject({
      window_end: '2026-12-01T10:05:00.000Z',
      // Per hour, so a window of minutes compares with the hourly history.
      since_change: {
        matches: 70,
        minutes: 3,
        per_hour: 1400,
      },
    });
    const insufficient = result?.since_change;
    expect(insufficient).not.toHaveProperty('before_same_minutes');
    expect(insufficient).not.toHaveProperty('before_per_hour');
    expect(toSeriesDigest(table, '2026-12-01T10:03:00.000Z')?.since_change).toMatchObject({
      minutes: 2,
      before_same_minutes: 30,
    });
    // Without a split there is no change to measure from.
    expect(toSeriesDigest(table)).not.toHaveProperty('since_change');
  });

  it('compares a sustained rise with the preceding hour and skips incomplete windows', () => {
    const split = Date.parse('2026-12-01T10:00:00Z');
    const rows = Array.from({ length: 121 }, (_, index): [string, number] => [
      new Date(split + (index - 61) * 60_000).toISOString(),
      index === 0 ? 500 : index === 1 ? 10 : 1,
    ]);
    const measure = (values: typeof rows) =>
      toSeriesDigest(
        tableOf(
          [
            ['bucket', 'date'],
            ['errors', 'long'],
          ],
          ...values
        ),
        new Date(split).toISOString()
      )?.since_change;
    const newSource = rows.map(([period, count]): [string, number] => [
      period,
      Date.parse(period) < split ? 0 : count,
    ]);
    expect(measure(newSource)).not.toHaveProperty('before_per_hour');
    expect(measure(rows)).toMatchObject({ minutes: 60, before_per_hour: 69 });
    expect(measure(rows.filter((_, index) => index !== 30))).not.toHaveProperty('before_per_hour');
    expect(measure(rows.filter((_, index) => index !== 90))).not.toHaveProperty('before_per_hour');
  });

  it('has no window end for a single bucket, whose spacing is unknown', () => {
    const table = tableOf(
      [
        ['bucket', 'date'],
        ['errors', 'long'],
      ],
      ['2026-12-01T10:00:00.000Z', 5]
    );

    expect(toSeriesDigest(table, '2026-12-01T10:00:00.000Z')).not.toHaveProperty('window_end');
  });

  it('digests a date_nanos bucket column', () => {
    const table = tableOf(
      [
        ['bucket', 'date_nanos'],
        ['errors', 'long'],
      ],
      ['2026-12-01T10:00:00.000Z', 5]
    );

    expect(toSeriesDigest(table)?.digest).toMatchObject({ buckets: 1, total: 5 });
  });

  it.each([
    [
      'a split inside the series reads the buckets before it and from it on',
      '2026-12-01T10:03:00.000Z',
      { buckets: 3, lowest: 0, highest: 2, median: 1 },
      { buckets: 1, lowest: 9, highest: 9, median: 9 },
    ],
    [
      'a split at the first bucket has no level before it',
      '2026-12-01T10:00:00.000Z',
      undefined,
      { buckets: 4, lowest: 0, highest: 9, median: 1.5 },
    ],
    [
      'a split after the last bucket has no level from it on',
      '2026-12-01T10:04:00.000Z',
      {
        buckets: 4,
        lowest: 0,
        highest: 9,
        median: 1.5,
      },
      undefined,
    ],
    ['no split has neither level', undefined, undefined, undefined],
  ])('%s', (_name, splitAt, before, after) => {
    const table = tableOf(
      [
        ['errors', 'long'],
        ['bucket', 'date'],
      ],
      [9, '2026-12-01T10:03:00.000Z'],
      [1, '2026-12-01T10:02:00.000Z'],
      [2, '2026-12-01T10:01:00.000Z'],
      [0, '2026-12-01T10:00:00.000Z']
    );

    const digest = toSeriesDigest(table, splitAt)?.digest;

    expect(digest?.before).toEqual(before);
    expect(digest?.after).toEqual(after);
  });

  it('has no first or last bucket with a match for a series of zeros', () => {
    const table = tableOf(
      [
        ['errors', 'long'],
        ['bucket', 'date'],
      ],
      [0, '2026-12-01T10:00:00.000Z']
    );

    expect(toSeriesDigest(table)?.digest).toEqual({
      buckets: 1,
      total: 0,
      peak: { period: '2026-12-01T10:00:00.000Z', matches: 0 },
    });
  });

  it.each([
    ['no date column', tableOf([['errors', 'long']], [3])],
    ['no number column', tableOf([['bucket', 'date']], ['2026-12-01T10:00:00.000Z'])],
    [
      'no row',
      tableOf([
        ['bucket', 'date'],
        ['errors', 'long'],
      ]),
    ],
  ])('gives no digest for a result with %s', (_name, table) => {
    expect(toSeriesDigest(table)).toBeUndefined();
  });
});

describe('toHistoryDigest', () => {
  const hours = (...counts: number[]) =>
    tableOf(
      [
        ['hour', 'date'],
        ['errors', 'long'],
      ],
      ...counts.map((count, index): [string, number] => [
        new Date(Date.parse('2026-12-01T00:00:00.000Z') + index * 3_600_000).toISOString(),
        count,
      ])
    );
  const DATA_START = Date.parse('2026-12-01T00:00:00.000Z');

  it('shows a level that held in every hour as chronic: every hour has matches', () => {
    expect(toHistoryDigest(hours(40, 38, 42, 40, 41, 39), DATA_START)).toEqual({
      hours: 6,
      hours_with_matches: 6,
      first_non_zero: '2026-12-01T00:00:00.000Z',
      last_non_zero: '2026-12-01T05:00:00.000Z',
      level: { lowest: 38, highest: 42, median: 40 },
      data_start: '2026-12-01T00:00:00.000Z',
    });
  });

  it('shows a signal that is new: the hours before it are empty', () => {
    expect(toHistoryDigest(hours(0, 0, 0, 0, 0, 3), DATA_START)).toMatchObject({
      hours: 6,
      hours_with_matches: 1,
      first_non_zero: '2026-12-01T05:00:00.000Z',
      level: { lowest: 0, highest: 3, median: 0 },
    });
  });

  it('drops the hours that began before the data did, and the hour the data started in', () => {
    // The first line came at 02:30: the 00:00 and 01:00 hours had no data, and 02:00 is partial.
    const digest = toHistoryDigest(hours(0, 0, 0, 5, 5, 5), Date.parse('2026-12-01T02:30:00.000Z'));

    expect(digest).toMatchObject({ hours: 3, hours_with_matches: 3, level: { lowest: 5 } });
    expect(digest?.data_start).toBe('2026-12-01T02:30:00.000Z');
  });

  it('has no digest when no whole hour is left, and when the result is not a series', () => {
    expect(
      toHistoryDigest(hours(1, 2), Date.parse('2026-12-01T01:30:00.000Z') + 3_600_000)
    ).toBeUndefined();
    expect(toHistoryDigest(tableOf([['errors', 'long']], [3]), DATA_START)).toBeUndefined();
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tableOf } from '../../../test_utils/esql_client';
import { toSeriesDigest } from './series_digest';

describe('toSeriesDigest', () => {
  it('digests every bucket and lists them newest first, whatever order they came in', () => {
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
      buckets: [
        { period: '2026-12-01T10:03:00.000Z', matches: 1 },
        { period: '2026-12-01T10:02:00.000Z', matches: 0 },
        { period: '2026-12-01T10:01:00.000Z', matches: 90 },
        { period: '2026-12-01T10:00:00.000Z', matches: 5 },
      ],
    });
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

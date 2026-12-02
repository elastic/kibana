/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HistogramInterval } from '../../../common/types/applications';
import { bucketTimestampsOf } from './bucket_timestamps';

const SECONDS = (value: number): HistogramInterval => ({ value, unit: 's' });
const HOUR = SECONDS(3600);

const bucketsOf = (
  timeZone: string,
  interval: HistogramInterval,
  start: string,
  end: string
): string[] =>
  bucketTimestampsOf({
    start: Date.parse(start),
    end: Date.parse(end),
    interval,
    timeZone,
  }).map((timestamp) => new Date(timestamp).toISOString());

describe('bucketTimestampsOf', () => {
  describe('in UTC', () => {
    it('starts at the bucket the range starts in and leaves out the one its end starts', () => {
      expect(
        bucketsOf('UTC', HOUR, '2026-01-15T10:20:00.000Z', '2026-01-15T14:00:00.000Z')
      ).toEqual([
        '2026-01-15T10:00:00.000Z',
        '2026-01-15T11:00:00.000Z',
        '2026-01-15T12:00:00.000Z',
        '2026-01-15T13:00:00.000Z',
      ]);
    });

    it('gives a range shorter than a bucket the bucket it is in', () => {
      expect(
        bucketsOf(
          'UTC',
          { value: 1, unit: 'd' },
          '2026-01-15T10:00:00.000Z',
          '2026-01-15T11:00:00.000Z'
        )
      ).toEqual(['2026-01-15T00:00:00.000Z']);
    });

    it.each([
      [
        '30s',
        SECONDS(30),
        '2026-01-15T10:00:10.000Z',
        '2026-01-15T10:01:10.000Z',
        ['10:00:00', '10:00:30', '10:01:00'],
      ],
      [
        '5m',
        SECONDS(300),
        '2026-01-15T10:02:00.000Z',
        '2026-01-15T10:15:00.000Z',
        ['10:00:00', '10:05:00', '10:10:00'],
      ],
      [
        '3h',
        SECONDS(10800),
        '2026-01-15T01:00:00.000Z',
        '2026-01-15T09:00:00.000Z',
        ['00:00:00', '03:00:00', '06:00:00'],
      ],
    ])('aligns every %s bucket to the epoch', (_, interval, start, end, times) => {
      expect(bucketsOf('UTC', interval, start, end)).toEqual(
        times.map((time) => `2026-01-15T${time}.000Z`)
      );
    });

    it.each([
      [
        '1w',
        { value: 1, unit: 'w' } as const,
        '2026-01-15T00:00:00.000Z',
        '2026-01-30T00:00:00.000Z',
        ['2026-01-12', '2026-01-19', '2026-01-26'],
      ],
      [
        '1M',
        { value: 1, unit: 'M' } as const,
        '2026-01-15T00:00:00.000Z',
        '2026-03-15T00:00:00.000Z',
        ['2026-01-01', '2026-02-01', '2026-03-01'],
      ],
      [
        '1y',
        { value: 1, unit: 'y' } as const,
        '2025-06-01T00:00:00.000Z',
        '2027-02-01T00:00:00.000Z',
        ['2025-01-01', '2026-01-01', '2027-01-01'],
      ],
    ])(
      'starts every %s bucket on a Monday or the first of a month or year',
      (_, interval, start, end, days) => {
        expect(bucketsOf('UTC', interval, start, end)).toEqual(
          days.map((day) => `${day}T00:00:00.000Z`)
        );
      }
    );
  });

  describe('in Europe/Madrid', () => {
    it('skips the hour clocks spring forward over', () => {
      expect(
        bucketsOf('Europe/Madrid', HOUR, '2026-03-28T23:00:00.000Z', '2026-03-29T03:00:00.000Z')
      ).toEqual([
        '2026-03-28T23:00:00.000Z',
        '2026-03-29T00:00:00.000Z',
        '2026-03-29T01:00:00.000Z',
        '2026-03-29T02:00:00.000Z',
      ]);
    });

    it('gives both of the hour repeated when clocks fall back a bucket', () => {
      expect(
        bucketsOf('Europe/Madrid', HOUR, '2026-10-24T23:00:00.000Z', '2026-10-25T03:00:00.000Z')
      ).toEqual([
        '2026-10-24T23:00:00.000Z',
        '2026-10-25T00:00:00.000Z',
        '2026-10-25T01:00:00.000Z',
        '2026-10-25T02:00:00.000Z',
      ]);
    });

    it('aligns 3h buckets to local time, the one clocks spring forward in an hour shorter', () => {
      expect(
        bucketsOf(
          'Europe/Madrid',
          SECONDS(10800),
          '2026-03-28T23:00:00.000Z',
          '2026-03-29T08:00:00.000Z'
        )
      ).toEqual([
        '2026-03-28T23:00:00.000Z',
        '2026-03-29T01:00:00.000Z',
        '2026-03-29T04:00:00.000Z',
        '2026-03-29T07:00:00.000Z',
      ]);
    });

    it.each([
      [
        '1d',
        { value: 1, unit: 'd' } as const,
        '2026-03-28T12:00:00.000Z',
        '2026-03-30T12:00:00.000Z',
        ['2026-03-27T23:00:00.000Z', '2026-03-28T23:00:00.000Z', '2026-03-29T22:00:00.000Z'],
      ],
      [
        '1d',
        { value: 1, unit: 'd' } as const,
        '2026-10-24T12:00:00.000Z',
        '2026-10-26T12:00:00.000Z',
        ['2026-10-23T22:00:00.000Z', '2026-10-24T22:00:00.000Z', '2026-10-25T23:00:00.000Z'],
      ],
      [
        '1w',
        { value: 1, unit: 'w' } as const,
        '2026-03-25T00:00:00.000Z',
        '2026-04-01T00:00:00.000Z',
        ['2026-03-22T23:00:00.000Z', '2026-03-29T22:00:00.000Z'],
      ],
      [
        '1M',
        { value: 1, unit: 'M' } as const,
        '2026-02-15T00:00:00.000Z',
        '2026-04-15T00:00:00.000Z',
        ['2026-01-31T23:00:00.000Z', '2026-02-28T23:00:00.000Z', '2026-03-31T22:00:00.000Z'],
      ],
      [
        '1y',
        { value: 1, unit: 'y' } as const,
        '2026-06-01T00:00:00.000Z',
        '2026-07-01T00:00:00.000Z',
        ['2025-12-31T23:00:00.000Z'],
      ],
    ])(
      'starts every %s bucket at local midnight, across daylight saving',
      (_, interval, start, end, keys) => {
        expect(bucketsOf('Europe/Madrid', interval, start, end)).toEqual(keys);
      }
    );
  });

  describe('in America/New_York', () => {
    it('starts days at local midnight on both sides of clocks falling back', () => {
      expect(
        bucketsOf(
          'America/New_York',
          { value: 1, unit: 'd' },
          '2026-10-31T12:00:00.000Z',
          '2026-11-02T12:00:00.000Z'
        )
      ).toEqual([
        '2026-10-31T04:00:00.000Z',
        '2026-11-01T04:00:00.000Z',
        '2026-11-02T05:00:00.000Z',
      ]);
    });

    it('skips the hour clocks spring forward over', () => {
      expect(
        bucketsOf('America/New_York', HOUR, '2026-03-08T06:00:00.000Z', '2026-03-08T09:00:00.000Z')
      ).toEqual([
        '2026-03-08T06:00:00.000Z',
        '2026-03-08T07:00:00.000Z',
        '2026-03-08T08:00:00.000Z',
      ]);
    });
  });

  describe('in a zone a quarter of an hour off', () => {
    it('starts hours at local o’clock, a quarter past in UTC', () => {
      expect(
        bucketsOf('Asia/Kathmandu', HOUR, '2026-01-15T00:00:00.000Z', '2026-01-15T03:00:00.000Z')
      ).toEqual([
        '2026-01-14T23:15:00.000Z',
        '2026-01-15T00:15:00.000Z',
        '2026-01-15T01:15:00.000Z',
        '2026-01-15T02:15:00.000Z',
      ]);
    });

    it.each([
      [
        '30s',
        SECONDS(30),
        '2026-01-15T00:00:10.000Z',
        '2026-01-15T00:01:10.000Z',
        ['00:00:00', '00:00:30', '00:01:00'],
      ],
      [
        '5m',
        SECONDS(300),
        '2026-01-15T00:02:00.000Z',
        '2026-01-15T00:15:00.000Z',
        ['00:00:00', '00:05:00', '00:10:00'],
      ],
    ])(
      'keeps %s buckets, which divide its offset, aligned to UTC',
      (_, interval, start, end, times) => {
        expect(bucketsOf('Asia/Kathmandu', interval, start, end)).toEqual(
          times.map((time) => `2026-01-15T${time}.000Z`)
        );
      }
    );
  });

  describe('in a UTC offset', () => {
    it('starts days at its midnight', () => {
      expect(
        bucketsOf(
          '+05:30',
          { value: 1, unit: 'd' },
          '2026-01-15T12:00:00.000Z',
          '2026-01-16T12:00:00.000Z'
        )
      ).toEqual(['2026-01-14T18:30:00.000Z', '2026-01-15T18:30:00.000Z']);
    });

    it('aligns 3h buckets to its local time', () => {
      expect(
        bucketsOf('+05:30', SECONDS(10800), '2026-01-15T00:00:00.000Z', '2026-01-15T06:00:00.000Z')
      ).toEqual([
        '2026-01-14T21:30:00.000Z',
        '2026-01-15T00:30:00.000Z',
        '2026-01-15T03:30:00.000Z',
      ]);
    });
  });

  it('fails on a time zone it does not know', () => {
    expect(() =>
      bucketsOf('Mars/Olympus_Mons', HOUR, '2026-01-15T00:00:00.000Z', '2026-01-15T03:00:00.000Z')
    ).toThrow('Unknown time zone [Mars/Olympus_Mons]');
  });
});

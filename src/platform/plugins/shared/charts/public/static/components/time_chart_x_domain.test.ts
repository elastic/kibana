/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getTimeChartXDomain } from './time_chart_x_domain';

const SECOND = 1000;
const HOUR = 60 * 60 * SECOND;
const DAY = 24 * HOUR;

describe('getTimeChartXDomain', () => {
  describe('fixed intervals', () => {
    it.each([
      // Histogram bars extend past `max` by one interval.
      [
        true,
        {
          min: 1_000,
          max: 2_000,
          minInterval: SECOND,
          lastBucketStart: 2_000,
          lastBucketEnd: 3_000,
        },
      ],
      // Lines and areas end at the last bucket's start, so `max` reaches `lastBucketEnd`.
      [
        false,
        {
          min: 1_000,
          max: 3_000,
          minInterval: SECOND,
          lastBucketStart: 2_000,
          lastBucketEnd: 3_000,
        },
      ],
    ])('computes domain for hasBars=%s with an explicit interval', (hasBars, expected) => {
      expect(
        getTimeChartXDomain({
          keys: [1_000, 2_000],
          interval: { value: 1, unit: 's' },
          range: { start: 1_500, end: 2_500 },
          timeZone: 'UTC',
          hasBars,
        })
      ).toEqual(expected);
    });

    it('accepts interval as nominal milliseconds', () => {
      expect(
        getTimeChartXDomain({
          keys: [2_000, 5_000],
          interval: SECOND,
          range: { start: 0, end: 10_000 },
          timeZone: 'UTC',
          hasBars: true,
        })
      ).toEqual({
        min: 0,
        max: 9_000,
        minInterval: SECOND,
        lastBucketStart: 9_000,
        lastBucketEnd: 10_000,
      });
    });

    it('reaches the end of a range past the last bucket', () => {
      expect(
        getTimeChartXDomain({
          keys: [1_000, 2_000],
          interval: { value: 1, unit: 's' },
          range: { start: 1_000, end: 5_000 },
          timeZone: 'UTC',
          hasBars: true,
        })
      ).toEqual({
        min: 1_000,
        max: 4_000,
        minInterval: SECOND,
        lastBucketStart: 4_000,
        lastBucketEnd: 5_000,
      });

      expect(
        getTimeChartXDomain({
          keys: [1_000, 2_000],
          interval: { value: 1, unit: 's' },
          range: { start: 1_000, end: 5_000 },
          timeZone: 'UTC',
          hasBars: false,
        })
      ).toEqual({
        min: 1_000,
        max: 5_000,
        minInterval: SECOND,
        lastBucketStart: 4_000,
        lastBucketEnd: 5_000,
      });
    });

    it('falls back to range bounds when keys are empty', () => {
      expect(
        getTimeChartXDomain({
          keys: [],
          interval: { value: 1, unit: 's' },
          range: { start: 1_000, end: 5_000 },
          timeZone: 'UTC',
          hasBars: true,
        })
      ).toEqual({
        min: 1_000,
        max: 4_000,
        minInterval: SECOND,
        lastBucketStart: 4_000,
        lastBucketEnd: 5_000,
      });
    });

    it('uses ES rounding for a fixed 3h bucket shortened by spring-forward DST', () => {
      // America/New_York springs forward on 2024-03-10 at 07:00Z (02:00 EST -> 03:00 EDT).
      // The 00:00 EST bucket ends at 03:00 EDT (07:00Z, 2 elapsed hours), not 08:00Z.
      const midnight = Date.parse('2024-03-10T05:00:00.000Z');
      const bucketEnd = Date.parse('2024-03-10T07:00:00.000Z');

      const result = getTimeChartXDomain({
        keys: [midnight],
        interval: { value: 3, unit: 'h' },
        range: { start: midnight, end: Date.parse('2024-03-10T06:00:00.000Z') },
        timeZone: 'America/New_York',
        hasBars: false,
      });

      expect(result).toEqual({
        min: midnight,
        max: bucketEnd,
        minInterval: 3 * HOUR,
        lastBucketStart: midnight,
        lastBucketEnd: bucketEnd,
      });
    });
  });

  describe('calendar intervals', () => {
    const months = ['2026-01-01', '2026-02-01', '2026-03-01'].map((day) =>
      Date.parse(`${day}T00:00:00.000Z`)
    );

    it('measures minInterval by the shortest month (February) and uses the real end of March', () => {
      const result = getTimeChartXDomain({
        keys: months,
        interval: { value: 1, unit: 'M' },
        range: { start: months[0], end: Date.parse('2026-03-31T12:00:00.000Z') },
        timeZone: 'UTC',
        hasBars: true,
      });

      expect(result).toEqual({
        min: months[0],
        // Shifted so `max + minInterval` reaches Apr 1 (the true end of 31-day March).
        max: Date.parse('2026-04-01T00:00:00.000Z') - 28 * DAY,
        minInterval: 28 * DAY,
        lastBucketStart: months[2],
        lastBucketEnd: Date.parse('2026-04-01T00:00:00.000Z'),
      });
    });

    it('extends non-bar domain to the real end of a 31-day last month', () => {
      const result = getTimeChartXDomain({
        keys: months,
        interval: { value: 1, unit: 'M' },
        range: { start: months[0], end: Date.parse('2026-03-31T12:00:00.000Z') },
        timeZone: 'UTC',
        hasBars: false,
      });

      expect(result).toEqual({
        min: months[0],
        max: Date.parse('2026-04-01T00:00:00.000Z'),
        minInterval: 28 * DAY,
        lastBucketStart: months[2],
        lastBucketEnd: Date.parse('2026-04-01T00:00:00.000Z'),
      });
    });

    it('handles DST spring-forward where the last day is 24h after a 23h DST day', () => {
      // America/New_York springs forward on 2026-03-08 (23h day); 2026-03-09 is a full 24h day.
      const days = [
        Date.parse('2026-03-08T05:00:00.000Z'), // 2026-03-08 00:00 EST
        Date.parse('2026-03-09T04:00:00.000Z'), // 2026-03-09 00:00 EDT
      ];
      const rangeEnd = Date.parse('2026-03-10T03:30:00.000Z'); // 23.5h into 2026-03-09

      const result = getTimeChartXDomain({
        keys: days,
        interval: DAY,
        range: { start: days[0], end: rangeEnd },
        timeZone: 'America/New_York',
        hasBars: true,
      });

      expect(result).toEqual({
        min: days[0],
        // Shifted so `max + 23h` reaches the full 24h end of the post-DST day.
        max: Date.parse('2026-03-10T04:00:00.000Z') - 23 * HOUR,
        minInterval: 23 * HOUR,
        lastBucketStart: days[1],
        lastBucketEnd: Date.parse('2026-03-10T04:00:00.000Z'),
      });
    });

    it('handles DST fall-back where the last day is 25h long', () => {
      // America/New_York falls back on 2026-11-01 (25h day).
      const days = [
        Date.parse('2026-10-31T04:00:00.000Z'), // 2026-10-31 00:00 EDT
        Date.parse('2026-11-01T04:00:00.000Z'), // 2026-11-01 00:00 EDT
      ];
      const rangeEnd = Date.parse('2026-11-02T04:30:00.000Z'); // 24.5h into 2026-11-01

      const result = getTimeChartXDomain({
        keys: days,
        interval: { value: 1, unit: 'd' },
        range: { start: days[0], end: rangeEnd },
        timeZone: 'America/New_York',
        hasBars: false,
      });

      expect(result).toEqual({
        min: days[0],
        max: Date.parse('2026-11-02T05:00:00.000Z'),
        minInterval: 24 * HOUR,
        lastBucketStart: days[1],
        lastBucketEnd: Date.parse('2026-11-02T05:00:00.000Z'),
      });
    });

    it('uses ES rounding when DST skips local midnight (America/Sao_Paulo)', () => {
      // On 2018-11-04 in America/Sao_Paulo, 00:00 jumps to 01:00 (03:00Z); next local midnight is 02:00Z.
      const dayStart = Date.parse('2018-11-04T03:00:00.000Z');
      const nextMidnight = Date.parse('2018-11-05T02:00:00.000Z');

      const result = getTimeChartXDomain({
        keys: [dayStart],
        interval: { value: 1, unit: 'd' },
        range: { start: dayStart, end: Date.parse('2018-11-05T01:00:00.000Z') },
        timeZone: 'America/Sao_Paulo',
        hasBars: false,
      });

      expect(result.lastBucketStart).toBe(dayStart);
      expect(result.lastBucketEnd).toBe(nextMidnight);
      expect(result.max).toBe(nextMidnight);
    });

    it('accepts DateRounding directly to distinguish fixed 24h from calendar 1d', () => {
      const days = [
        Date.parse('2026-03-08T05:00:00.000Z'), // 23h spring-forward day in America/New_York
        Date.parse('2026-03-09T04:00:00.000Z'),
      ];
      const range = { start: days[0], end: Date.parse('2026-03-10T03:30:00.000Z') };

      const calendarResult = getTimeChartXDomain({
        keys: days,
        interval: { kind: 'calendar', unit: 'day', amount: 1 },
        range,
        timeZone: 'America/New_York',
        hasBars: false,
      });
      const fixedResult = getTimeChartXDomain({
        keys: days,
        interval: { kind: 'fixed', widthMs: DAY },
        range,
        timeZone: 'America/New_York',
        hasBars: false,
      });

      expect(calendarResult.minInterval).toBe(23 * HOUR);
      expect(calendarResult.lastBucketEnd).toBe(Date.parse('2026-03-10T04:00:00.000Z'));
      expect(fixedResult.minInterval).toBe(DAY);
      expect(fixedResult.lastBucketEnd).toBe(Date.parse('2026-03-10T04:00:00.000Z'));
    });

    it('extends past the last calendar bucket when range.end exceeds its real end', () => {
      const rangeEnd = Date.parse('2026-05-15T00:00:00.000Z');
      const result = getTimeChartXDomain({
        keys: months.slice(0, 2), // Jan, Feb (ends Mar 1)
        interval: { value: 1, unit: 'M' },
        range: { start: months[0], end: rangeEnd },
        timeZone: 'UTC',
        hasBars: false,
      });

      expect(result.max).toBe(rangeEnd);
      expect(result.lastBucketEnd).toBe(rangeEnd);
    });
  });

  describe('computedDomain', () => {
    it('uses precomputed bucket bounds and computes calendar-aware lastBucketEnd', () => {
      const jan = Date.parse('2026-01-01T00:00:00.000Z');
      const feb = Date.parse('2026-02-01T00:00:00.000Z');
      const mar = Date.parse('2026-03-01T00:00:00.000Z');
      const apr = Date.parse('2026-04-01T00:00:00.000Z');

      expect(
        getTimeChartXDomain({
          keys: [jan, feb, mar],
          interval: { value: 1, unit: 'M' },
          range: { start: jan, end: Date.parse('2026-03-30T00:00:00.000Z') },
          timeZone: 'UTC',
          hasBars: true,
          computedDomain: { min: jan, max: mar },
        })
      ).toEqual({
        min: jan,
        max: apr - 28 * DAY,
        minInterval: 28 * DAY,
        lastBucketStart: mar,
        lastBucketEnd: apr,
      });

      expect(
        getTimeChartXDomain({
          keys: [jan, feb, mar],
          interval: { value: 1, unit: 'M' },
          range: { start: jan, end: Date.parse('2026-03-30T00:00:00.000Z') },
          timeZone: 'UTC',
          hasBars: false,
          computedDomain: { min: jan, max: mar },
        })
      ).toEqual({
        min: jan,
        max: apr,
        minInterval: 28 * DAY,
        lastBucketStart: mar,
        lastBucketEnd: apr,
      });
    });
  });
});

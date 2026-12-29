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
const DAY = 24 * 60 * 60 * SECOND;

describe('getTimeChartXDomain', () => {
  const base = {
    keys: [2 * SECOND, 5 * SECOND],
    interval: SECOND,
    range: { start: 0, end: 10 * SECOND },
    timeZone: 'UTC',
  };

  describe('extent', () => {
    it('ends at the last bucket start when there are bars', () => {
      expect(getTimeChartXDomain({ ...base, hasBars: true })).toEqual({
        min: 0,
        max: 9 * SECOND,
        minInterval: SECOND,
      });
    });

    it('extends the max by one interval when there are no bars', () => {
      expect(getTimeChartXDomain({ ...base, hasBars: false })).toEqual({
        min: 0,
        max: 10 * SECOND,
        minInterval: SECOND,
      });
    });

    it('keeps a last key that is past the end of the range', () => {
      const keys = [2 * SECOND, 9.5 * SECOND];

      expect(getTimeChartXDomain({ ...base, keys, hasBars: true })).toHaveProperty(
        'max',
        9.5 * SECOND
      );
      expect(getTimeChartXDomain({ ...base, keys, hasBars: false })).toHaveProperty(
        'max',
        10.5 * SECOND
      );
    });

    it('starts at the first key when it is before the range start', () => {
      expect(
        getTimeChartXDomain({ ...base, keys: [-3 * SECOND, 5 * SECOND], hasBars: true })
      ).toHaveProperty('min', -3 * SECOND);
    });

    it('uses the precomputed domain instead of the keys and range', () => {
      const computedDomain = { min: 500, max: 8500 };

      expect(getTimeChartXDomain({ ...base, computedDomain, hasBars: true })).toEqual({
        min: 500,
        max: 8500,
        minInterval: SECOND,
      });
      expect(getTimeChartXDomain({ ...base, computedDomain, hasBars: false })).toEqual({
        min: 500,
        max: 9500,
        minInterval: SECOND,
      });
    });
  });

  describe('minInterval', () => {
    it('keeps the nominal interval for fixed-width units', () => {
      expect(getTimeChartXDomain({ ...base, hasBars: true })).toHaveProperty('minInterval', SECOND);
    });

    it('uses the shortest real bucket width for calendar units', () => {
      const months = ['2026-01-01', '2026-02-01', '2026-03-01'].map((day) =>
        Date.parse(`${day}T00:00:00.000Z`)
      );

      expect(
        getTimeChartXDomain({
          keys: months,
          interval: 30 * DAY,
          range: { start: months[0], end: Date.parse('2026-03-30T00:00:00.000Z') },
          timeZone: 'UTC',
          hasBars: true,
        })
      ).toEqual({ min: months[0], max: months[2], minInterval: 28 * DAY });
    });

    it('measures calendar days in the given time zone', () => {
      // 2024-03-10 is 23 hours long in America/New_York (spring forward).
      const days = ['2024-03-09T05:00:00.000Z', '2024-03-10T05:00:00.000Z'].map((day) =>
        Date.parse(day)
      );

      expect(
        getTimeChartXDomain({
          keys: days,
          interval: DAY,
          range: { start: days[0], end: Date.parse('2024-03-11T04:00:00.000Z') },
          timeZone: 'America/New_York',
          hasBars: true,
        })
      ).toHaveProperty('minInterval', 23 * 60 * 60 * SECOND);
    });
  });
});

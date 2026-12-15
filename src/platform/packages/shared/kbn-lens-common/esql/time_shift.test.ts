/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import moment from 'moment';
import { resolveTimeShift } from './time_shift';

describe('time_shift_utils', () => {
  describe('resolveTimeShift', () => {
    const dateString = '2022-11-02T00:00:00.000Z';
    // shift by 2 days + 2500 s (to get a shift which is not a multiple of the given interval)
    const shiftedDate = moment(dateString).subtract(175300, 's').toISOString();

    const utc = { targetBars: 100, timeZone: 'UTC' };

    function getDateRange(val = dateString) {
      return {
        fromDate: moment(val).subtract('1', 'd').toISOString(),
        toDate: moment(val).add('1', 'd').toISOString(),
      };
    }

    it('should not change a relative time shift', () => {
      for (const val of ['1d', 'previous']) {
        expect(resolveTimeShift(val, getDateRange(), utc)).toBe(val);
      }
    });

    it('should change absolute values to relative in seconds (rounded) with start anchor', () => {
      expect(resolveTimeShift(`startAt(${shiftedDate})`, getDateRange(), utc))
        // the raw value is 88900s, but that's not a multiple of the range interval
        // so it will be rounded to the next interval multiple, then decremented by 1 interval unit (1800s)
        // in order to include the provided date
        .toBe('90000s');
    });

    it('should change absolute values to relative in seconds (rounded) with end anchor', () => {
      expect(resolveTimeShift(`endAt(${shiftedDate})`, getDateRange(), utc))
        // the raw value is 261700s, but that's not a multiple of the range interval
        // so it will be rounded to the next interval multiple
        .toBe('261000s');
    });

    it('should convert previous relative time shift to seconds (rounded) when a date histogram is present', () => {
      expect(resolveTimeShift(`previous`, getDateRange(), { ...utc, hasDateHistogram: true })).toBe(
        '171000s'
      );
    });

    it('should round to the buckets of the time zone the histogram aligns in', () => {
      // 100 hours minus 1 ms from a UTC hour: 1h buckets in UTC, but 3h in Asia/Kolkata, where
      // hours start at half past the UTC hour and add a 101st bucket.
      const dateRange = {
        fromDate: '2024-01-01T00:00:00.000Z',
        toDate: '2024-01-05T03:59:59.999Z',
      };
      const shift = 'startAt(2023-12-31T23:00:00.000Z)';

      expect(resolveTimeShift(shift, dateRange, utc)).toBe('3600s');
      expect(
        resolveTimeShift(shift, dateRange, { targetBars: 100, timeZone: 'Asia/Kolkata' })
      ).toBe('10800s');
    });

    it('should keep the shift unrounded when the range is empty', () => {
      const dateRange = { fromDate: dateString, toDate: dateString };

      expect(resolveTimeShift(`startAt(${shiftedDate})`, dateRange, utc)).toBe('175300s');
      expect(() =>
        resolveTimeShift('previous', dateRange, { ...utc, hasDateHistogram: true })
      ).not.toThrow();
    });

    it('should always include the passed date in the computed interval', () => {
      const dateRange = getDateRange();
      for (const anchor of ['startAt', 'endAt']) {
        const [shift] = resolveTimeShift(`${anchor}(${shiftedDate})`, dateRange, utc)!.split('s');
        expect(
          moment(shiftedDate).isBetween(
            moment(dateRange.fromDate).subtract(Number(shift), 's'),
            moment(dateRange.toDate).subtract(Number(shift), 's')
          )
        );
      }
    });
  });
});

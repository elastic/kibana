/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import moment from 'moment';

import {
  getInvalidReason,
  isOutOfRange,
  resolveDateLimits,
  snapRoundedBoundToLimit,
} from './date_limits';

const NOW = new Date('2026-06-04T12:30:00.000Z');

describe('resolveDateLimits', () => {
  it('resolves datemath against the given instant, rounding maxDate up', () => {
    expect(resolveDateLimits({ minDate: 'now-3d/d', maxDate: 'now/d' }, NOW)).toEqual({
      minDate: moment(NOW).subtract(3, 'd').startOf('d').toDate(),
      maxDate: moment(NOW).endOf('d').toDate(),
    });
  });

  it('resolves ISO dates', () => {
    expect(resolveDateLimits({ minDate: '2026-01-15T00:00:00.000Z' }, NOW).minDate).toEqual(
      new Date('2026-01-15T00:00:00.000Z')
    );
  });

  it('ignores limits that are not set, or are neither datemath nor ISO', () => {
    expect(resolveDateLimits({ minDate: 'Jun 1, 2026' }, NOW)).toEqual({
      minDate: undefined,
      maxDate: undefined,
    });
  });
});

describe('snapRoundedBoundToLimit', () => {
  it('snaps a start that is earlier than minDate only because of rounding', () => {
    expect(snapRoundedBoundToLimit('now-3d/h', 'start', { minDate: 'now-3d' }, NOW)).toBe('now-3d');
  });

  it('snaps an end that is later than maxDate only because of rounding', () => {
    expect(snapRoundedBoundToLimit('now/d', 'end', { maxDate: 'now' }, NOW)).toBe('now');
  });

  it('keeps a bound that would cross the limit without rounding', () => {
    expect(snapRoundedBoundToLimit('now-4d/h', 'start', { minDate: 'now-3d' }, NOW)).toBe(
      'now-4d/h'
    );
  });

  it('keeps a rounded bound that is inside the limit', () => {
    expect(snapRoundedBoundToLimit('now-1d/d', 'start', { minDate: 'now-3d' }, NOW)).toBe(
      'now-1d/d'
    );
  });

  it('keeps bounds that are not rounded, or have no limit on their side', () => {
    expect(snapRoundedBoundToLimit('now-4d', 'start', { minDate: 'now-3d' }, NOW)).toBe('now-4d');
    expect(snapRoundedBoundToLimit('now-4d/h', 'start', { maxDate: 'now' }, NOW)).toBe('now-4d/h');
  });
});

describe('getInvalidReason', () => {
  const startDate = new Date('2026-06-02T00:00:00.000Z');
  const endDate = new Date('2026-06-03T00:00:00.000Z');

  it('returns unparsable when a date is missing', () => {
    expect(getInvalidReason({ startDate: null, endDate })).toBe('unparsable');
    expect(getInvalidReason({ startDate, endDate: null })).toBe('unparsable');
  });

  it('returns startAfterEnd when the start is later than the end', () => {
    expect(getInvalidReason({ startDate: endDate, endDate: startDate })).toBe('startAfterEnd');
  });

  it('accepts a range that starts and ends at the same instant', () => {
    expect(getInvalidReason({ startDate, endDate: startDate })).toBeUndefined();
  });

  it('returns beforeMinDate and afterMaxDate for ranges that cross a limit', () => {
    expect(
      getInvalidReason({ startDate, endDate }, { minDate: new Date('2026-06-02T00:00:00.001Z') })
    ).toBe('beforeMinDate');
    expect(
      getInvalidReason({ startDate, endDate }, { maxDate: new Date('2026-06-02T23:59:59.999Z') })
    ).toBe('afterMaxDate');
  });

  it('accepts a range that touches both limits', () => {
    expect(
      getInvalidReason({ startDate, endDate }, { minDate: startDate, maxDate: endDate })
    ).toBeUndefined();
  });
});

describe('isOutOfRange', () => {
  it('is true only for the limit reasons', () => {
    expect(isOutOfRange({ invalidReason: 'beforeMinDate' })).toBe(true);
    expect(isOutOfRange({ invalidReason: 'afterMaxDate' })).toBe(true);
    expect(isOutOfRange({ invalidReason: 'startAfterEnd' })).toBe(false);
    expect(isOutOfRange({})).toBe(false);
  });
});

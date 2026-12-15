/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import dateMath from '@elastic/datemath';

import type {
  DateString,
  ResolvedDateLimits,
  TimeRange,
  TimeRangeInvalidReason,
  TimeRangeTransformOptions,
} from '../types';

type DateLimits = Pick<TimeRangeTransformOptions, 'minDate' | 'maxDate'>;

/** Matches a datemath bound that ends in a rounding (`now/d`, `now-3d/h`), capturing the unrounded part. */
const ROUNDED_BOUND_RE = /^(now(?:[+-]\d+(?:ms|[smhdwMy]))?)\/(?:ms|[smhdwMy])$/;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(T|\s+\d|$)/;
const DATE_MATH_RE = /^now([/|+-]|$)/;

/**
 * Resolves a datemath or ISO string to a date, or `undefined` when it is not set or is
 * neither. Other strings are rejected up front, so moment never falls back to `Date()`.
 */
function resolveDateString(
  dateString: DateString | undefined,
  options: { roundUp?: boolean; forceNow: Date }
): Date | undefined {
  if (!dateString || !(ISO_DATE_RE.test(dateString) || DATE_MATH_RE.test(dateString))) {
    return undefined;
  }
  const parsed = dateMath.parse(dateString, options);
  return parsed?.isValid() ? parsed.toDate() : undefined;
}

/**
 * Resolves `minDate` and `maxDate` to dates against `forceNow`. `maxDate` rounds up, like a
 * range end, so `maxDate="now/d"` allows the whole of today.
 */
export function resolveDateLimits(
  { minDate, maxDate }: DateLimits,
  forceNow: Date = new Date()
): ResolvedDateLimits {
  return {
    minDate: resolveDateString(minDate, { forceNow }),
    maxDate: resolveDateString(maxDate, { roundUp: true, forceNow }),
  };
}

/**
 * Returns the limit in place of a bound that crosses it only because the bound is rounded:
 * the start `now-3d/h` with `minDate="now-3d"`, or the end `now/d` of "Today" with
 * `maxDate="now"`. Any other bound is returned unchanged, so it stays invalid if it crosses.
 */
export function snapRoundedBoundToLimit(
  bound: DateString,
  side: 'start' | 'end',
  limits: DateLimits,
  forceNow: Date
): DateString {
  const limit = side === 'start' ? limits.minDate : limits.maxDate;
  const match = bound.match(ROUNDED_BOUND_RE);
  if (!limit || !match) return bound;

  const roundUp = side === 'end';
  const limitDate = resolveDateString(limit, { roundUp, forceNow });
  const roundedDate = resolveDateString(bound, { roundUp, forceNow });
  const unroundedDate = resolveDateString(match[1], { forceNow });
  if (!limitDate || !roundedDate || !unroundedDate) return bound;

  const isInside = (date: Date) =>
    side === 'start'
      ? date.getTime() >= limitDate.getTime()
      : date.getTime() <= limitDate.getTime();

  return !isInside(roundedDate) && isInside(unroundedDate) ? limit : bound;
}

/** Returns why a range is invalid, or `undefined` when it is valid. */
export function getInvalidReason(
  { startDate, endDate }: Pick<TimeRange, 'startDate' | 'endDate'>,
  { minDate, maxDate }: ResolvedDateLimits = {}
): TimeRangeInvalidReason | undefined {
  if (startDate === null || endDate === null) return 'unparsable';
  if (startDate.getTime() > endDate.getTime()) return 'startAfterEnd';
  if (minDate && startDate.getTime() < minDate.getTime()) return 'beforeMinDate';
  if (maxDate && endDate.getTime() > maxDate.getTime()) return 'afterMaxDate';
  return undefined;
}

/** Returns `true` when a range is invalid only because it crosses `minDate` or `maxDate`. */
export function isOutOfRange({ invalidReason }: Pick<TimeRange, 'invalidReason'>): boolean {
  return invalidReason === 'beforeMinDate' || invalidReason === 'afterMaxDate';
}

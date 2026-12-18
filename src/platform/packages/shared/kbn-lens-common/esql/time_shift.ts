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
  isAbsoluteTimeShift,
  parseAbsoluteTimeShift,
  parseTimeShift,
} from '@kbn/data-plugin/common';
import { ianaTimeZoneOrUtc, pickDateRounding } from '@kbn/es-date-rounding';
import type { DateRange } from '../types';

export function parseTimeShiftWrapper(timeShiftString: string, dateRange: DateRange) {
  if (isAbsoluteTimeShift(timeShiftString.trim())) {
    return parseAbsoluteTimeShift(timeShiftString, {
      from: dateRange.fromDate,
      to: dateRange.toDate,
    }).value;
  }
  return parseTimeShift(timeShiftString);
}

function closestMultipleOfInterval(duration: number, interval: number) {
  if (duration % interval === 0) {
    return duration;
  }
  return Math.ceil(duration / interval) * interval;
}

interface TimeShiftRounding {
  /** Number of buckets the date histogram is picked for, a positive integer. */
  targetBars: number;
  /** Time zone the date histogram aligns its buckets in. */
  timeZone: string | undefined;
  hasDateHistogram?: boolean;
}

function roundAbsoluteInterval(
  timeShift: string,
  dateRange: DateRange,
  { targetBars, timeZone }: TimeShiftRounding
) {
  const from = moment(dateRange.fromDate).valueOf();
  const to = moment(dateRange.toDate).valueOf();
  // An empty or invalid range has no buckets to line up with, so the shift is kept as is.
  const intervalMs =
    Number.isFinite(from) && Number.isFinite(to) && from < to
      ? pickDateRounding(targetBars, { from, to, timeZone: ianaTimeZoneOrUtc(timeZone) }).nominalMs
      : 1;
  const duration = parseTimeShiftWrapper(timeShift, dateRange);
  if (typeof duration !== 'string') {
    const roundingOffset = timeShift.startsWith('end') ? intervalMs : 0;
    return `${
      (closestMultipleOfInterval(duration.asMilliseconds(), intervalMs) - roundingOffset) / 1000
    }s`;
  }
}

/**
 * Turn an absolute time shift, or `previous` above a date histogram, into a relative shift that is a
 * whole number of the histogram's buckets, so the shifted series lines up with the chart.
 */
export function resolveTimeShift(
  timeShift: string | undefined,
  dateRange: DateRange,
  rounding: TimeShiftRounding
) {
  if (timeShift && isAbsoluteTimeShift(timeShift)) {
    return roundAbsoluteInterval(timeShift, dateRange, rounding);
  }
  // Translate a relative "previous" shift into an absolute endAt(<current range start timestamp>)
  if (timeShift && rounding.hasDateHistogram && timeShift === 'previous') {
    return roundAbsoluteInterval(`endAt(${dateRange.fromDate})`, dateRange, rounding);
  }
  return timeShift;
}

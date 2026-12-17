/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import moment from 'moment-timezone';
import type { DateRounding } from '@kbn/es-date-rounding';
import { ianaTimeZoneOrUtc, nextBucketKey } from '@kbn/es-date-rounding';
import { getAdjustedInterval } from './endzones';

export type TimeChartIntervalUnit = 'ms' | 's' | 'm' | 'h' | 'd' | 'w' | 'M' | 'y';

export interface TimeChartInterval {
  value: number;
  unit: TimeChartIntervalUnit;
}

export type TimeChartIntervalInput = TimeChartInterval | DateRounding | number;

export interface TimeChartXDomainInput {
  /** Sorted, unique bucket start timestamps in epoch milliseconds. */
  keys: readonly number[];
  /** Bucket interval as `{ value, unit }`, `DateRounding`, or nominal milliseconds. */
  interval: TimeChartIntervalInput;
  /** Queried time range in epoch milliseconds. */
  range: { start: number; end: number };
  /** IANA timezone used for calendar bucket boundaries. */
  timeZone: string;
  /** Whether the chart draws bars, whose histogram mode extends past `max` by one interval. */
  hasBars: boolean;
  /** Optional precomputed bucket start bounds (e.g. ES|QL `computedDomain`). */
  computedDomain?: { min: number; max: number };
}

export interface TimeChartXDomain {
  min: number;
  max: number;
  minInterval: number;
  /** Real start timestamp of the last bucket (unshifted even when `max` shifts for longer bar buckets). */
  lastBucketStart: number;
  /** Calendar/DST-aware end timestamp of the last bucket in epoch milliseconds. */
  lastBucketEnd: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const UNITS_DESC: readonly TimeChartIntervalUnit[] = ['y', 'M', 'w', 'd', 'h', 'm', 's', 'ms'];
const CALENDAR_UNITS: ReadonlySet<TimeChartIntervalUnit> = new Set(['d', 'w', 'M', 'y']);
const ROUNDING_UNIT_TO_MOMENT: Record<'day' | 'isoWeek' | 'month' | 'year', TimeChartIntervalUnit> =
  {
    day: 'd',
    isoWeek: 'w',
    month: 'M',
    year: 'y',
  };

interface ResolvedInterval {
  value: number;
  unit: TimeChartIntervalUnit;
  nominalMs: number;
  isCalendar: boolean;
  rounding?: DateRounding;
}

const toDateRounding = (
  value: number,
  unit: TimeChartIntervalUnit,
  nominalMs: number
): DateRounding | undefined => {
  switch (unit) {
    case 'ms':
    case 's':
    case 'm':
    case 'h':
      return Number.isSafeInteger(nominalMs) && nominalMs > 0
        ? { kind: 'fixed', widthMs: nominalMs }
        : undefined;
    case 'd':
      if (!Number.isSafeInteger(value) || value <= 0) return undefined;
      return value === 1
        ? { kind: 'calendar', unit: 'day', amount: 1 }
        : { kind: 'fixed', widthMs: value * DAY_MS };
    case 'w':
      return value === 1 ? { kind: 'calendar', unit: 'isoWeek', amount: 1 } : undefined;
    case 'M':
      return Number.isSafeInteger(value) && value > 0
        ? { kind: 'calendar', unit: 'month', amount: value }
        : undefined;
    case 'y':
      return Number.isSafeInteger(value) && value > 0
        ? { kind: 'calendar', unit: 'year', amount: value }
        : undefined;
    default:
      return undefined;
  }
};

const resolveInterval = (interval: TimeChartIntervalInput): ResolvedInterval => {
  if (typeof interval === 'object' && 'kind' in interval) {
    if (interval.kind === 'fixed') {
      const duration = moment.duration(interval.widthMs);
      const unit = UNITS_DESC.find((u) => Number.isInteger(duration.as(u))) ?? 'ms';
      return {
        value: duration.as(unit),
        unit,
        nominalMs: interval.widthMs,
        isCalendar: false,
        rounding: interval,
      };
    }

    const unit = ROUNDING_UNIT_TO_MOMENT[interval.unit];
    return {
      value: interval.amount,
      unit,
      nominalMs: moment.duration(interval.amount, unit).asMilliseconds(),
      isCalendar: true,
      rounding: interval,
    };
  }

  if (typeof interval === 'number') {
    const duration = moment.duration(interval);
    const unit = UNITS_DESC.find((u) => Number.isInteger(duration.as(u))) ?? 'ms';
    const value = duration.as(unit);
    return {
      value,
      unit,
      nominalMs: interval,
      isCalendar: CALENDAR_UNITS.has(unit),
      rounding: toDateRounding(value, unit, interval),
    };
  }

  const nominalMs = moment.duration(interval.value, interval.unit).asMilliseconds();
  return {
    value: interval.value,
    unit: interval.unit,
    nominalMs,
    isCalendar: CALENDAR_UNITS.has(interval.unit),
    rounding: toDateRounding(interval.value, interval.unit, nominalMs),
  };
};

const addInterval = (timestamp: number, resolved: ResolvedInterval, timeZone: string): number => {
  if (resolved.rounding && Number.isFinite(timestamp)) {
    const next = nextBucketKey(timestamp, resolved.rounding, ianaTimeZoneOrUtc(timeZone));
    // Guard against clock rollbacks where nextBucketKey can step backward for repeated local dates.
    if (next > timestamp) {
      return next;
    }
  }
  return resolved.isCalendar
    ? moment.tz(timestamp, timeZone).add(resolved.value, resolved.unit).valueOf()
    : timestamp + resolved.nominalMs;
};

/**
 * Computes the x-axis domain and calendar-aware last bucket bounds for a date histogram chart.
 */
export const getTimeChartXDomain = ({
  keys,
  interval,
  range,
  timeZone,
  hasBars,
  computedDomain,
}: TimeChartXDomainInput): TimeChartXDomain => {
  const resolved = resolveInterval(interval);
  const minInterval =
    keys.length > 0 && resolved.isCalendar
      ? getAdjustedInterval(keys, resolved.value, resolved.unit, timeZone)
      : resolved.nominalMs;

  if (computedDomain) {
    const lastBucketStart = computedDomain.max;
    const lastBucketEnd = addInterval(computedDomain.max, resolved, timeZone);
    return {
      min: computedDomain.min,
      // Histogram bars extend the x-axis to `max + minInterval`; shift `max` so a last bucket
      // longer than `minInterval` (e.g. a 31-day month after Feb, or post-DST day) still reaches `lastBucketEnd`.
      max: hasBars ? Math.max(lastBucketStart, lastBucketEnd - minInterval) : lastBucketEnd,
      minInterval,
      lastBucketStart,
      lastBucketEnd,
    };
  }

  const domainMin = keys.length > 0 ? Math.min(keys[0], range.start) : range.start;

  let lastBucketStart: number;
  let lastBucketEnd: number;
  if (keys.length > 0) {
    const lastKey = keys[keys.length - 1];
    const lastKeyEnd = addInterval(lastKey, resolved, timeZone);
    if (range.end <= lastKeyEnd) {
      // Keep the real bucket when the range ends inside it (including variable-length calendar
      // buckets and DST-shortened/lengthened buckets) instead of shifting via `nominalMs`.
      lastBucketStart = lastKey;
      lastBucketEnd = lastKeyEnd;
    } else {
      lastBucketStart = range.end - resolved.nominalMs;
      lastBucketEnd = range.end;
    }
  } else {
    lastBucketStart = range.end - resolved.nominalMs;
    lastBucketEnd = range.end;
  }

  return {
    min: domainMin,
    // Histogram bars extend the x-axis to `max + minInterval`; shift `max` so a last bucket
    // longer than `minInterval` still reaches `lastBucketEnd` and renders its right endzone.
    max: hasBars ? Math.max(lastBucketStart, lastBucketEnd - minInterval) : lastBucketEnd,
    minInterval,
    lastBucketStart,
    lastBucketEnd,
  };
};

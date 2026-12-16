/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import moment from 'moment-timezone';
import { getAdjustedInterval } from './endzones';

export type TimeChartIntervalUnit = 'ms' | 's' | 'm' | 'h' | 'd' | 'w' | 'M' | 'y';

export interface TimeChartInterval {
  value: number;
  unit: TimeChartIntervalUnit;
}

export interface TimeChartXDomainInput {
  /** Sorted, unique bucket start timestamps in epoch milliseconds. */
  keys: readonly number[];
  /** Bucket interval as `{ value, unit }` or nominal milliseconds. */
  interval: TimeChartInterval | number;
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
  /** Calendar/DST-aware end timestamp of the last bucket in epoch milliseconds. */
  lastBucketEnd: number;
}

const UNITS_DESC: readonly TimeChartIntervalUnit[] = ['y', 'M', 'w', 'd', 'h', 'm', 's', 'ms'];
const CALENDAR_UNITS: ReadonlySet<TimeChartIntervalUnit> = new Set(['d', 'w', 'M', 'y']);

const resolveInterval = (
  interval: TimeChartInterval | number
): { value: number; unit: TimeChartIntervalUnit; nominalMs: number; isCalendar: boolean } => {
  if (typeof interval === 'number') {
    const duration = moment.duration(interval);
    const unit = UNITS_DESC.find((u) => Number.isInteger(duration.as(u))) ?? 'ms';
    return {
      value: duration.as(unit),
      unit,
      nominalMs: interval,
      isCalendar: CALENDAR_UNITS.has(unit),
    };
  }

  return {
    value: interval.value,
    unit: interval.unit,
    nominalMs: moment.duration(interval.value, interval.unit).asMilliseconds(),
    isCalendar: CALENDAR_UNITS.has(interval.unit),
  };
};

const addInterval = (
  timestamp: number,
  {
    value,
    unit,
    nominalMs,
    isCalendar,
  }: { value: number; unit: TimeChartIntervalUnit; nominalMs: number; isCalendar: boolean },
  timeZone: string
): number =>
  isCalendar ? moment.tz(timestamp, timeZone).add(value, unit).valueOf() : timestamp + nominalMs;

/**
 * Computes the x-axis domain and calendar-aware last bucket end for a date histogram chart.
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
    const lastBucketEnd = addInterval(computedDomain.max, resolved, timeZone);
    return {
      min: computedDomain.min,
      // Histogram bars extend the x-axis to `max + minInterval`; shift `max` so a last bucket
      // longer than `minInterval` (e.g. a 31-day month after Feb, or post-DST day) still reaches `lastBucketEnd`.
      max: hasBars ? Math.max(computedDomain.max, lastBucketEnd - minInterval) : lastBucketEnd,
      minInterval,
      lastBucketEnd,
    };
  }

  const domainMin = keys.length > 0 ? Math.min(keys[0], range.start) : range.start;

  let lastBucketStart: number;
  let lastBucketEnd: number;
  if (keys.length > 0 && resolved.isCalendar) {
    const lastKey = keys[keys.length - 1];
    const lastKeyEnd = addInterval(lastKey, resolved, timeZone);
    if (range.end <= lastKeyEnd) {
      // Keep the real calendar bucket when the range ends inside a longer bucket (e.g. a 31-day
      // month or a 25h DST fall-back day) instead of shifting `lastBucketStart` via `nominalMs`.
      lastBucketStart = lastKey;
      lastBucketEnd = lastKeyEnd;
    } else {
      lastBucketStart = range.end - resolved.nominalMs;
      lastBucketEnd = range.end;
    }
  } else {
    lastBucketStart =
      keys.length > 0
        ? Math.max(range.end - resolved.nominalMs, keys[keys.length - 1])
        : range.end - resolved.nominalMs;
    lastBucketEnd = lastBucketStart + resolved.nominalMs;
  }

  return {
    min: domainMin,
    // Histogram bars extend the x-axis to `max + minInterval`; shift `max` so a last bucket
    // longer than `minInterval` still reaches `lastBucketEnd` and renders its right endzone.
    max: hasBars ? Math.max(lastBucketStart, lastBucketEnd - minInterval) : lastBucketEnd,
    minInterval,
    lastBucketEnd,
  };
};

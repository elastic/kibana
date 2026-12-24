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

type TimeChartIntervalUnit = 'ms' | 's' | 'm' | 'h' | 'd' | 'w' | 'M' | 'y';

export interface TimeChartXDomainInput {
  /** Sorted, unique bucket start timestamps in epoch milliseconds. */
  keys: number[];
  /** Nominal bucket interval in milliseconds. */
  interval: number;
  /** Queried time range in epoch milliseconds. */
  range: { start: number; end: number };
  /** IANA timezone used for calendar bucket boundaries. */
  timeZone: string;
  /** Whether the chart draws bars, whose domain ends at the last bucket start. */
  hasBars: boolean;
  /** Optional precomputed bucket start bounds (e.g. ES|QL `computedDomain`). */
  computedDomain?: { min: number; max: number };
}

export interface TimeChartXDomain {
  min: number;
  max: number;
  /** The nominal interval, or the shortest real bucket width in the data for calendar units. */
  minInterval: number;
}

// Largest to smallest, so the first unit that divides the interval evenly is the coarsest one.
const UNITS_DESC: readonly TimeChartIntervalUnit[] = ['y', 'M', 'w', 'd', 'h', 'm', 's', 'ms'];
const CALENDAR_UNITS: readonly TimeChartIntervalUnit[] = ['d', 'w', 'M', 'y'];

/**
 * Computes the x-axis domain of a date histogram chart.
 *
 * The extent comes from the precomputed domain (ES|QL) or directly from the data for DSL/agg
 * responses, which already contain the full grid via extended_bounds + min_doc_count: 0.
 */
export const getTimeChartXDomain = ({
  keys,
  interval,
  range,
  timeZone,
  hasBars,
  computedDomain,
}: TimeChartXDomainInput): TimeChartXDomain => {
  const domainMin = computedDomain ? computedDomain.min : Math.min(keys[0], range.start);
  const domainMaxValue = computedDomain
    ? computedDomain.max
    : Math.max(range.end - interval, keys[keys.length - 1]);
  const max = hasBars ? domainMaxValue : domainMaxValue + interval;

  const duration = moment.duration(interval);
  const unit = UNITS_DESC.find((u) => Number.isInteger(duration.as(u)));
  const minInterval =
    keys.length && unit && CALENDAR_UNITS.includes(unit)
      ? getAdjustedInterval(keys, duration.as(unit), unit, timeZone)
      : interval;

  return { min: domainMin, max, minInterval };
};

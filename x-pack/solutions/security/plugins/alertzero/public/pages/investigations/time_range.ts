/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import dateMath from '@kbn/datemath';
import { DEFAULT_INVESTIGATIONS_HISTOGRAM_BUCKETS } from '@kbn/agentic-investigations-plugin/common/investigations/constants';
import type { QueueFilters } from './queue_state';

const HOUR_MS = 60 * 60 * 1000;

/** How close to now a range's end may be and still count as ending now. */
const NOW_TOLERANCE_MS = 1000;

export type TimeRangeMove = 'previous' | 'next' | 'zoomOut';

/** A creation-time range as epoch milliseconds. */
export interface ResolvedTimeRange {
  from: number;
  to: number;
}

type CreatedRange = Pick<QueueFilters, 'createdFrom' | 'createdTo'>;

/** Resolves the queue's date math bounds against `now`. Undefined when they do not form a range. */
export const resolveTimeRange = (
  createdFrom: string,
  createdTo: string,
  now: Date = new Date()
): ResolvedTimeRange | undefined => {
  const from = dateMath.parse(createdFrom, { forceNow: now });
  const to = dateMath.parse(createdTo, { forceNow: now, roundUp: true });
  if (!from?.isValid() || !to?.isValid() || to.valueOf() <= from.valueOf()) {
    return undefined;
  }
  return { from: from.valueOf(), to: to.valueOf() };
};

/** True when the range already reaches now, so there is nothing later to move to. */
export const isAtNow = ({ to }: ResolvedTimeRange, now: Date = new Date()): boolean =>
  to >= now.getTime() - NOW_TOLERANCE_MS;

/**
 * Moves the range by its own length (`previous`, `next`) or doubles it around its centre
 * (`zoomOut`). The result is absolute, and never ends after `now`: a move that would is slid back
 * so the range keeps its new length.
 */
export const moveTimeRange = (
  range: ResolvedTimeRange,
  move: TimeRangeMove,
  now: Date = new Date()
): CreatedRange => {
  const length = range.to - range.from;
  const moved: ResolvedTimeRange = {
    previous: { from: range.from - length, to: range.from },
    next: { from: range.to, to: range.to + length },
    zoomOut: { from: range.from - length / 2, to: range.to + length / 2 },
  }[move];
  const overshoot = Math.max(0, moved.to - now.getTime());

  return {
    createdFrom: new Date(moved.from - overshoot).toISOString(),
    createdTo: new Date(moved.to - overshoot).toISOString(),
  };
};

/**
 * How many buckets the count chart asks for: one per hour for ranges of up to two days, and the
 * default otherwise.
 */
export const getHistogramBucketCount = (
  createdFrom: string,
  createdTo: string,
  now: Date = new Date()
): number => {
  const range = resolveTimeRange(createdFrom, createdTo, now);
  if (!range) {
    return DEFAULT_INVESTIGATIONS_HISTOGRAM_BUCKETS;
  }
  const hours = Math.ceil((range.to - range.from) / HOUR_MS);
  return Math.min(Math.max(hours, 1), DEFAULT_INVESTIGATIONS_HISTOGRAM_BUCKETS);
};

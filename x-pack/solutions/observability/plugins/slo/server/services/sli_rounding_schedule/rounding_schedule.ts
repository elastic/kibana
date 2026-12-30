/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DatedSliIndexRounding } from '../../../common/constants';
import { MAX_ROUNDING_SCHEDULE_SEGMENTS } from '../../../common/constants';
import type { SliIndexRounding } from '../../domain/models';
import { DAY_MS } from '../tasks/sli_indices/sli_indices';
// Leaves the migration of the per-SLO SLI pipelines time to run before the first cutover.
const MIN_CUTOVER_DELAY_MS = 7 * DAY_MS;
// Covers the write-to-pipeline gap, ES retries and clock skew between Kibana nodes; `now` is read after the lock wait.
export const MIN_SEGMENT_START_DELAY_MS = 5 * 60 * 1000;

// `legacy` routes a document with the rounding its per-SLO pipeline used before the routing pipeline.
export type ScheduleRounding = DatedSliIndexRounding | 'legacy';

// The rounding of the documents with a @timestamp at or after `from`, or of every document before the
// next segment when `from` is null.
export interface RoundingSegment {
  from: string | null;
  rounding: ScheduleRounding;
}

// Segments sorted by `from`, the first one starting with a null `from`. A segment in effect never changes:
// changing it would route a rollup bucket rewritten later to another index than the original document.
export type RoundingSchedule = readonly RoundingSegment[];

const REQUESTED_TO_DATED_ROUNDING: Readonly<
  Record<SliIndexRounding['rounding'], DatedSliIndexRounding>
> = {
  monthly: 'M',
  weekly: 'w',
  daily: 'd',
};

const DATED_TO_REQUESTED_ROUNDING: Readonly<
  Record<DatedSliIndexRounding, SliIndexRounding['rounding']>
> = {
  M: 'monthly',
  w: 'weekly',
  d: 'daily',
};

/** Returns the API name of a dated SLI index rounding. */
export const toSliIndexRoundingName = (
  rounding: DatedSliIndexRounding
): SliIndexRounding['rounding'] => DATED_TO_REQUESTED_ROUNDING[rounding];

export const toDatedSliIndexRounding = (
  requested: SliIndexRounding['rounding'] | undefined,
  defaultRounding: DatedSliIndexRounding
): DatedSliIndexRounding =>
  requested === undefined ? defaultRounding : REQUESTED_TO_DATED_ROUNDING[requested];

const startOfUtcMonth = (now: Date, monthOffset: number): number =>
  Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + monthOffset, 1);

/** Returns the first UTC midnight at least MIN_SEGMENT_START_DELAY_MS after now. */
export const getNextSegmentStart = (now: Date): string => {
  const earliest = new Date(now.getTime() + MIN_SEGMENT_START_DELAY_MS);
  const startOfDay = Date.UTC(
    earliest.getUTCFullYear(),
    earliest.getUTCMonth(),
    earliest.getUTCDate()
  );
  const start = startOfDay === earliest.getTime() ? startOfDay : startOfDay + DAY_MS;
  return new Date(start).toISOString();
};

/** Returns the first UTC month start at least 7 days after now. */
export const getCutover = (now: Date): string => {
  const nextMonth = startOfUtcMonth(now, 1);
  const cutover =
    nextMonth - now.getTime() >= MIN_CUTOVER_DELAY_MS ? nextMonth : startOfUtcMonth(now, 2);
  return new Date(cutover).toISOString();
};

/** Returns the schedule created now: dated SLI indices keep their legacy rounding until the cutover. */
export const createRoundingSchedule = ({
  chosen,
  hasDatedIndices,
  now,
}: {
  chosen: DatedSliIndexRounding;
  hasDatedIndices: boolean;
  now: Date;
}): RoundingSchedule =>
  hasDatedIndices
    ? [
        { from: null, rounding: 'legacy' },
        { from: getCutover(now), rounding: chosen },
      ]
    : [{ from: null, rounding: chosen }];

/**
 * Returns the schedule applying the target rounding from the first UTC midnight at least
 * MIN_SEGMENT_START_DELAY_MS after now. A segment starting within that delay counts as in effect.
 */
export const convergeRoundingSchedule = (
  schedule: RoundingSchedule,
  target: DatedSliIndexRounding,
  now: Date
): RoundingSchedule => {
  const last = schedule[schedule.length - 1];
  if (last.rounding === target) {
    return schedule;
  }

  // A segment starting at least MIN_SEGMENT_START_DELAY_MS after now is changed in place, keeping its
  // start, or dropped when the target is the rounding before it. A full schedule is returned unchanged:
  // the saved object cannot hold another segment.
  if (last.from !== null && Date.parse(last.from) - now.getTime() >= MIN_SEGMENT_START_DELAY_MS) {
    const inEffect = schedule.slice(0, -1);
    return inEffect[inEffect.length - 1].rounding === target
      ? inEffect
      : [...inEffect, { from: last.from, rounding: target }];
  }

  return schedule.length >= MAX_ROUNDING_SCHEDULE_SEGMENTS
    ? schedule
    : [...schedule, { from: getNextSegmentStart(now), rounding: target }];
};

/** Tells whether the converged schedule applies the target rounding: false only when the schedule is full. */
export const canApplyRounding = (
  schedule: RoundingSchedule,
  target: DatedSliIndexRounding,
  now: Date
): boolean => {
  const converged = convergeRoundingSchedule(schedule, target, now);
  return converged[converged.length - 1].rounding === target;
};

/** Tells whether only the first segment has a null start and may be `legacy`, and the starts increase. */
export const isValidRoundingSchedule = (schedule: RoundingSchedule): boolean =>
  schedule.length > 0 &&
  schedule.every(({ from, rounding }, index) => {
    if (index === 0) {
      return from === null;
    }
    const previousFrom = schedule[index - 1].from;
    const start = from === null ? NaN : Date.parse(from);
    return (
      rounding !== 'legacy' &&
      Number.isFinite(start) &&
      (previousFrom === null || start > Date.parse(previousFrom))
    );
  });

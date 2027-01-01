/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment-timezone';
import type { unitOfTime } from 'moment';
import { Frequency, RRule } from '@kbn/rrule';
import type { Rrule } from '@kbn/response-ops-scheduling-types';
import { adHocRunStatus } from '../../../common/constants';
import type { AdHocRunSchedule } from '../../data/ad_hoc_run/types';
import { MAX_SCHEDULE_ENTRIES, type CalculateScheduleResult } from './calculate_schedule';

const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

interface Period {
  unit: unitOfTime.DurationConstructor;
  /** The shortest and longest a period can be, DST included */
  minMs: number;
  maxMs: number;
}

const PERIODS: Record<Rrule['freq'], Period> = {
  [Frequency.MONTHLY]: {
    unit: 'M',
    minMs: 28 * MS_PER_DAY - MS_PER_HOUR,
    maxMs: 31 * MS_PER_DAY + MS_PER_HOUR,
  },
  [Frequency.WEEKLY]: {
    unit: 'w',
    minMs: 7 * MS_PER_DAY - MS_PER_HOUR,
    maxMs: 7 * MS_PER_DAY + MS_PER_HOUR,
  },
  [Frequency.DAILY]: {
    unit: 'd',
    minMs: MS_PER_DAY - MS_PER_HOUR,
    maxMs: MS_PER_DAY + MS_PER_HOUR,
  },
  [Frequency.HOURLY]: { unit: 'h', minMs: MS_PER_HOUR, maxMs: MS_PER_HOUR },
};

/**
 * The rrule has no occurrences before its dtstart, so we move the dtstart by whole periods to
 * just before the backfill start. This keeps the occurrences in step with the real ones, so an
 * "every 2 days" rule still runs on the same days.
 */
const getAnchorBefore = (rrule: Rrule, dtstart: string, startMs: number): Date => {
  const { unit, minMs, maxMs } = PERIODS[rrule.freq];
  const original = moment(dtstart).tz(rrule.tzid);
  const gapMs = original.valueOf() - startMs;
  // Periods to move back: enough to land before the start, but not too far when the dtstart
  // is already way before it
  const periods =
    gapMs > 0
      ? Math.ceil(gapMs / (minMs * rrule.interval))
      : -Math.floor(-gapMs / (maxMs * rrule.interval));
  // Moving a monthly dtstart can land on a shorter month (i.e. Mar 31 -> Feb 28). That's fine:
  // Task Manager clamps the day the same way, so its runs drift to the 28th too.
  return original
    .clone()
    .subtract(periods * rrule.interval, unit)
    .toDate();
};

/** Formats a slice length with the biggest unit that fits it exactly, like `1d` or `90m`. */
const formatSliceInterval = (ms: number): string => {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds % 86400 === 0) return `${seconds / 86400}d`;
  if (seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
};

/**
 * Returns the occurrence after `date`, computed like Task Manager does for the live runs: with
 * `@kbn/rrule` and the previous run as dtstart.
 */
const getNextOccurrence = (rrule: Rrule, date: Date): Date | undefined =>
  new RRule({ ...rrule, dtstart: date }).after(new Date(date.getTime() + 1)) ?? undefined;

/**
 * Returns at most `maxRuns` run dates, the occurrences after the start up to the end included.
 */
const getRunAts = (rrule: Rrule, anchor: Date, startMs: number, endMs: number, maxRuns: number) => {
  const runAts: number[] = [];
  let occurrence = getNextOccurrence(rrule, anchor);
  while (occurrence && occurrence.getTime() <= startMs) {
    occurrence = getNextOccurrence(rrule, occurrence);
  }
  while (occurrence && occurrence.getTime() <= endMs && runAts.length < maxRuns) {
    runAts.push(occurrence.getTime());
    occurrence = getNextOccurrence(rrule, occurrence);
  }
  // The last run ends exactly at the backfill end, even if it's not an occurrence
  if (runAts.length < maxRuns && runAts[runAts.length - 1] !== endMs) {
    runAts.push(endMs);
  }
  return runAts;
};

interface CalculateRruleScheduleOpts {
  rrule: Rrule;
  /** Used when the rrule has no dtstart, i.e. the next run of the rule task */
  fallbackDtstart?: string;
  ranges: Array<{ start: string; end: string }>;
}

/**
 * Splits the backfill ranges at the rrule occurrences. Each run covers the time from the
 * previous run (or the range start) to its own `runAt`, and its `interval` is that length.
 */
export function calculateRruleSchedule({
  rrule,
  fallbackDtstart,
  ranges,
}: CalculateRruleScheduleOpts): CalculateScheduleResult {
  const dtstart = rrule.dtstart ?? fallbackDtstart ?? ranges[0].start;
  const schedule: AdHocRunSchedule[] = [];

  for (const range of ranges) {
    const startMs = new Date(range.start).getTime();
    const endMs = new Date(range.end).getTime();
    const anchor = getAnchorBefore(rrule, dtstart, startMs);

    const remaining = MAX_SCHEDULE_ENTRIES - schedule.length;
    // Ask for one more run than we can keep, to know if we're truncating
    const runAts = getRunAts(rrule, anchor, startMs, endMs, remaining + 1);

    let previousRunAt = startMs;
    for (const runAt of runAts.slice(0, remaining)) {
      schedule.push({
        status: adHocRunStatus.PENDING,
        runAt: new Date(runAt).toISOString(),
        interval: formatSliceInterval(runAt - previousRunAt),
      });
      previousRunAt = runAt;
    }

    if (runAts.length > remaining) {
      return { schedule, truncated: true };
    }
  }

  return { schedule, truncated: false };
}

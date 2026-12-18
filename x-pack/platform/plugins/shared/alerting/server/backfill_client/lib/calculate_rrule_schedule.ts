/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RRuleTemporal } from 'rrule-temporal';
import { Frequency } from '@kbn/rrule';
import type { Rrule } from '@kbn/response-ops-scheduling-types';
import { transformRruleToRruleString } from '@kbn/response-ops-schedule-schema';
import { adHocRunStatus } from '../../../common/constants';
import type { AdHocRunSchedule } from '../../data/ad_hoc_run/types';
import { MAX_SCHEDULE_ENTRIES, type CalculateScheduleResult } from './calculate_schedule';

const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

interface Period {
  /** The shortest a period can be, DST included. Used to move the dtstart back far enough. */
  minMs: number;
  toDuration: (
    count: number
  ) => { months: number } | { weeks: number } | { days: number } | { hours: number };
}

const PERIODS: Record<Rrule['freq'], Period> = {
  [Frequency.MONTHLY]: {
    minMs: 28 * MS_PER_DAY - MS_PER_HOUR,
    toDuration: (months) => ({ months }),
  },
  [Frequency.WEEKLY]: { minMs: 7 * MS_PER_DAY - MS_PER_HOUR, toDuration: (weeks) => ({ weeks }) },
  [Frequency.DAILY]: { minMs: MS_PER_DAY - MS_PER_HOUR, toDuration: (days) => ({ days }) },
  [Frequency.HOURLY]: { minMs: MS_PER_HOUR, toDuration: (hours) => ({ hours }) },
};

const createRrule = (rrule: Rrule, dtstart: string) =>
  new RRuleTemporal({ rruleString: transformRruleToRruleString({ ...rrule, dtstart }) });

/**
 * The rrule has no occurrences before its dtstart, so when the dtstart is after the backfill
 * start we move it back by whole periods. This keeps the occurrences in step with the real ones,
 * so an "every 2 days" rule still runs on the same days.
 */
const createRruleStartingBefore = (rrule: Rrule, dtstart: string, startMs: number) => {
  const rule = createRrule(rrule, dtstart);
  const { dtstart: dtstartDateTime } = rule.options();
  const gapMs = dtstartDateTime.epochMilliseconds - startMs;
  if (gapMs <= 0) {
    return rule;
  }
  const { minMs, toDuration } = PERIODS[rrule.freq];
  const periods = Math.ceil(gapMs / (minMs * rrule.interval));
  const movedDtstart = dtstartDateTime.subtract(toDuration(periods * rrule.interval));
  return createRrule(rrule, movedDtstart.toInstant().toString());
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
 * Returns at most `maxRuns` run dates, the occurrences after the start up to the end included.
 * We walk the occurrences with `next()` since `between()` throws past 10k occurrences.
 */
const getRunAts = (rule: RRuleTemporal, startMs: number, endMs: number, maxRuns: number) => {
  const runAts: number[] = [];
  let occurrence = rule.next(new Date(startMs));
  while (occurrence && occurrence.epochMilliseconds <= endMs && runAts.length < maxRuns) {
    runAts.push(occurrence.epochMilliseconds);
    occurrence = rule.next(occurrence);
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
    const rule = createRruleStartingBefore(rrule, dtstart, startMs);

    const remaining = MAX_SCHEDULE_ENTRIES - schedule.length;
    // Ask for one more run than we can keep, to know if we're truncating
    const runAts = getRunAts(rule, startMs, endMs, remaining + 1);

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

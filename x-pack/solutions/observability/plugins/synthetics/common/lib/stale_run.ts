/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment';
import type { CronSchedule } from './cron_schedule';
import { DEFAULT_CRON_TIMEZONE, getNextCronRuns } from './cron_schedule';

// A monitor/location whose most recent run is older than ~2 schedule intervals
// — with a 15-minute floor — has effectively stopped reporting and its last
// status can no longer be trusted as current, so it is surfaced as `stale`
// rather than its last-known up/down. Shared by the server (live-window
// freshness guard) and the client (promoting `pending` monitors whose last run
// happened before the window) so the threshold can't drift between the two.
export const STALE_FRESHNESS_FLOOR_MINUTES = 15;

const MAX_CRON_GRACE_MS = 30 * 60_000;

/** The least time a run gets to report before it counts as missing. */
export const gracePeriodMs = (type?: string): number => (type === 'browser' ? 5 : 1) * 60_000;

/**
 * When a cron monitor that last ran at `afterMs` is overdue: its next planned run plus a grace
 * period. Monitors with the same cron start together and queue on the agent, so the grace is half
 * the gap to the run after that, up to 30 minutes, and at least `minGraceMs`.
 */
export const getCronRunDeadline = (
  schedule: CronSchedule,
  afterMs: number,
  minGraceMs: number
): number | undefined => {
  const [nextRun, followingRun = nextRun] = getNextCronRuns(schedule, afterMs, 2);
  if (nextRun === undefined) {
    return undefined;
  }
  return nextRun + Math.max(minGraceMs, Math.min((followingRun - nextRun) / 2, MAX_CRON_GRACE_MS));
};

export interface RunSchedule {
  /** Minutes between runs, the longest gap for a cron schedule. */
  schedule: string | number;
  cron?: string;
  timezone?: string;
  type?: string;
}

export const isRunStale = (
  timestamp: string | undefined,
  { schedule, cron, timezone = DEFAULT_CRON_TIMEZONE, type }: RunSchedule,
  now: moment.MomentInput = undefined
): boolean => {
  if (!timestamp) {
    return false;
  }
  const reference = now ? moment(now) : moment();
  const ageMinutes = reference.diff(moment(timestamp), 'minutes');
  const deadline = cron
    ? getCronRunDeadline({ cron, timezone }, Date.parse(timestamp), gracePeriodMs(type))
    : undefined;
  if (deadline !== undefined) {
    return ageMinutes > STALE_FRESHNESS_FLOOR_MINUTES && reference.valueOf() > deadline;
  }
  return ageMinutes > Math.max((Number(schedule) || 0) * 2, STALE_FRESHNESS_FLOOR_MINUTES);
};

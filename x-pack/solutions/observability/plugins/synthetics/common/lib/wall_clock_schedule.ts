/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ScheduleUnit } from '../runtime_types/monitor_management/monitor_configs';

/**
 * Wall-clock schedules run at fixed instants instead of "N minutes after the monitor started".
 * Two monitors with the same wall-clock schedule share the same planned run times, whenever they
 * were created.
 *
 * - `every_minutes`: every N minutes on the clock (N divides 60), for example every minute on the
 *   minute. The instants are aligned to the hour in UTC, so the time zone is irrelevant.
 * - `daily`: once a day at a local `HH:mm` in an IANA time zone.
 */
export const WALL_CLOCK_EVERY_MINUTES_OPTIONS = [1, 2, 3, 5, 10, 15, 20, 30, 60] as const;

export type WallClockScheduleType = 'every_minutes' | 'daily';

export interface WallClockSchedule {
  type: WallClockScheduleType;
  /** Required for `every_minutes`. */
  every_minutes?: number;
  /** Required for `daily`, 24 hour `HH:mm`. */
  time?: string;
  /** IANA time zone. Used by `daily`, `UTC` otherwise. */
  timezone: string;
}

const MS_PER_MINUTE = 60 * 1000;
const MINUTES_PER_DAY = 24 * 60;
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const isValidTimezone = (timezone: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return true;
  } catch (e) {
    return false;
  }
};

const parseTime = (time: string | undefined): { hours: number; minutes: number } | undefined => {
  const match = time ? TIME_PATTERN.exec(time) : null;
  return match ? { hours: Number(match[1]), minutes: Number(match[2]) } : undefined;
};

/** Returns a message describing what is wrong with the schedule, or `undefined` when it is valid. */
export const getWallClockScheduleError = (schedule: WallClockSchedule): string | undefined => {
  if (!isValidTimezone(schedule.timezone)) {
    return `Unknown time zone "${schedule.timezone}". Use an IANA time zone such as "Asia/Kolkata" or "UTC".`;
  }
  if (schedule.type === 'every_minutes') {
    const everyMinutes = schedule.every_minutes;
    if (
      everyMinutes === undefined ||
      !(WALL_CLOCK_EVERY_MINUTES_OPTIONS as readonly number[]).includes(everyMinutes)
    ) {
      return `every_minutes must be one of ${WALL_CLOCK_EVERY_MINUTES_OPTIONS.join(', ')}.`;
    }
    return undefined;
  }
  if (!parseTime(schedule.time)) {
    return 'time must be a 24 hour time formatted as HH:mm, for example "09:00".';
  }
  return undefined;
};

/** Offset of `timezone` from UTC, in minutes, at the given instant. */
export const getUtcOffsetMinutes = (timezone: string, atMs: number): number => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(atMs));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second')
  );
  // Drop the sub-second part, `asUtc` was built from whole seconds.
  return Math.round((asUtc - Math.floor(atMs / 1000) * 1000) / MS_PER_MINUTE);
};

/**
 * The 5 field UTC cron expression Heartbeat evaluates. Heartbeat evaluates cron in its own scheduler
 * time zone, which is the host time zone unless `heartbeat.scheduler.location` is set, so a private
 * location host is expected to run in UTC.
 *
 * `daily` uses the UTC offset of the time zone at `atMs`. It is not DST aware beyond that: the
 * expression has to be generated again after a DST change, which every policy sync does.
 */
export const wallClockToUtcCron = (
  schedule: WallClockSchedule,
  atMs: number = Date.now()
): string => {
  if (schedule.type === 'every_minutes') {
    const everyMinutes = schedule.every_minutes ?? 1;
    return everyMinutes >= 60 ? '0 * * * *' : `*/${everyMinutes} * * * *`;
  }
  const { hours, minutes } = parseTime(schedule.time) ?? { hours: 0, minutes: 0 };
  const offset = getUtcOffsetMinutes(schedule.timezone, atMs);
  const utcMinuteOfDay =
    (((hours * 60 + minutes - offset) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return `${utcMinuteOfDay % 60} ${Math.floor(utcMinuteOfDay / 60)} * * *`;
};

/** The cadence of the schedule, kept in `schedule.number`/`unit` for code that reads intervals. */
export const wallClockToInterval = (
  schedule: WallClockSchedule
): { number: string; unit: ScheduleUnit } => ({
  number: String(schedule.type === 'daily' ? MINUTES_PER_DAY : (schedule.every_minutes ?? 1)),
  unit: ScheduleUnit.MINUTES,
});

/** Local calendar date of `atMs` in `timezone`. */
const getLocalDate = (timezone: string, atMs: number) => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(new Date(atMs));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return { year: get('year'), month: get('month') - 1, day: get('day') };
};

/** The instant at which the local wall clock in `timezone` reads the given date and time. */
const zonedTimeToUtcMs = (
  timezone: string,
  { year, month, day }: { year: number; month: number; day: number },
  hours: number,
  minutes: number
): number => {
  const naive = Date.UTC(year, month, day, hours, minutes);
  const firstGuess = naive - getUtcOffsetMinutes(timezone, naive) * MS_PER_MINUTE;
  // Near a DST change the offset at the first guess can differ, apply the offset at the result.
  return naive - getUtcOffsetMinutes(timezone, firstGuess) * MS_PER_MINUTE;
};

/** The next `count` planned run times (epoch ms) strictly after `afterMs`. */
export const getNextWallClockRuns = (
  schedule: WallClockSchedule,
  afterMs: number = Date.now(),
  count: number = 1
): number[] => {
  const runs: number[] = [];
  if (schedule.type === 'every_minutes') {
    const stepMs = (schedule.every_minutes ?? 1) * MS_PER_MINUTE;
    let next = (Math.floor(afterMs / stepMs) + 1) * stepMs;
    while (runs.length < count) {
      runs.push(next);
      next += stepMs;
    }
    return runs;
  }

  const { hours, minutes } = parseTime(schedule.time) ?? { hours: 0, minutes: 0 };
  const today = getLocalDate(schedule.timezone, afterMs);
  // Start a day early: the local date can be a day behind or ahead of the UTC date.
  for (let dayOffset = -1; runs.length < count && dayOffset < count + 3; dayOffset++) {
    const candidate = zonedTimeToUtcMs(
      schedule.timezone,
      { ...today, day: today.day + dayOffset },
      hours,
      minutes
    );
    if (candidate > afterMs) {
      runs.push(candidate);
    }
  }
  return runs;
};

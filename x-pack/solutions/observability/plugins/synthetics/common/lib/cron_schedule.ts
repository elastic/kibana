/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import moment from 'moment-timezone';
import { ScheduleUnit } from '../runtime_types/monitor_management/monitor_configs';

/**
 * Cron schedules run at fixed instants instead of "N minutes after the monitor started". Two
 * monitors with the same cron schedule share the same planned run times, whenever they were created.
 *
 * The dialect is the 5 field cron every cron engine agrees on: `minute hour day-of-month month
 * day-of-week`, numeric only. Each field is a comma separated list of `*`, `a`, `a-b`, a step over
 * `*` (every n) or a step over a range. Day of week is 0-6 with 0 as Sunday. Day of month and day of
 * week cannot both be restricted, engines disagree on whether that means "and" or "or".
 *
 * Heartbeat evaluates cron in a single process wide time zone, not per monitor, so Kibana sends it
 * the equivalent UTC expression. That is not possible for every expression in a non UTC time zone,
 * `getCronScheduleError` reports the ones that are not.
 */

export const DEFAULT_CRON_TIMEZONE = 'UTC';

export interface CronSchedule {
  cron: string;
  /** IANA time zone the cron expression is written in. */
  timezone: string;
}

interface CronFieldSpec {
  getName: () => string;
  min: number;
  max: number;
}

const FIELD_SPECS: readonly CronFieldSpec[] = [
  {
    getName: () =>
      i18n.translate('xpack.synthetics.cronSchedule.field.minute', { defaultMessage: 'minute' }),
    min: 0,
    max: 59,
  },
  {
    getName: () =>
      i18n.translate('xpack.synthetics.cronSchedule.field.hour', { defaultMessage: 'hour' }),
    min: 0,
    max: 23,
  },
  {
    getName: () =>
      i18n.translate('xpack.synthetics.cronSchedule.field.dayOfMonth', {
        defaultMessage: 'day of month',
      }),
    min: 1,
    max: 31,
  },
  {
    getName: () =>
      i18n.translate('xpack.synthetics.cronSchedule.field.month', { defaultMessage: 'month' }),
    min: 1,
    max: 12,
  },
  {
    getName: () =>
      i18n.translate('xpack.synthetics.cronSchedule.field.dayOfWeek', {
        defaultMessage: 'day of week',
      }),
    min: 0,
    max: 6,
  },
];

interface ParsedCron {
  minutes: number[];
  hours: number[];
  daysOfMonth: number[];
  months: number[];
  daysOfWeek: number[];
  /**
   * The 5 fields rewritten from the parsed values: `*` for a full field, otherwise a list of values and ranges. Heartbeat's
   * parser rejects some text this parser accepts (a step of 60, leading zeros), and only treats a literal `*` as an
   * unrestricted day, so the raw text is never sent.
   */
  text: string[];
}

type Result<T> = { value: T; error?: undefined } | { value?: undefined; error: string };

const MS_PER_MINUTE = 60 * 1000;
const MINUTES_PER_DAY = 24 * 60;
// Enough to reach a 29th of February from any date, and to see a few runs of a yearly schedule.
const MAX_SEARCH_DAYS = 366 * 8;
/** Cron schedules have to run at least once in this many minutes, see `getLongestGapMinutes`. */
export const MAX_CRON_GAP_MINUTES = 7 * 24 * 60;
const FIELD_PART = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/;

const isFull = (values: number[], index: number): boolean =>
  values.length === FIELD_SPECS[index].max - FIELD_SPECS[index].min + 1;

const parseField = (text: string, { getName, min, max }: CronFieldSpec): Result<number[]> => {
  const values = new Set<number>();
  for (const part of text.split(',')) {
    const match = FIELD_PART.exec(part);
    if (!match) {
      return {
        error: i18n.translate('xpack.synthetics.cronSchedule.error.invalidField', {
          defaultMessage:
            'Invalid {name} field "{text}". Use numbers, "*", ranges (1-5), steps (*/5) and lists (1,15).',
          values: { name: getName(), text },
        }),
      };
    }
    const [, base, rawStart, rawEnd, rawStep] = match;
    const isWildcard = base === '*';
    if (rawStep !== undefined && !isWildcard && rawEnd === undefined) {
      return {
        error: i18n.translate('xpack.synthetics.cronSchedule.error.stepNeedsRange', {
          defaultMessage: 'Invalid {name} field "{text}". A step needs "*" or a range, like */5.',
          values: { name: getName(), text },
        }),
      };
    }
    const start = isWildcard ? min : Number(rawStart);
    const end = isWildcard ? max : rawEnd === undefined ? start : Number(rawEnd);
    const step = rawStep === undefined ? 1 : Number(rawStep);
    if (start < min || end > max || start > end || step < 1) {
      return {
        error: i18n.translate('xpack.synthetics.cronSchedule.error.outOfRange', {
          defaultMessage: 'The {name} field "{text}" must be within {min}-{max}.',
          values: { name: getName(), text, min, max },
        }),
      };
    }
    for (let value = start; value <= end; value += step) {
      values.add(value);
    }
  }
  return { value: [...values].sort((a, b) => a - b) };
};

/** Writes sorted values as `*`, or a list in which 3 or more consecutive values become a range. */
const formatSet = (values: number[], index: number): string => {
  if (isFull(values, index)) {
    return '*';
  }
  const parts: string[] = [];
  let start = 0;
  for (let end = 0; end < values.length; end++) {
    if (values[end + 1] === values[end] + 1) {
      continue;
    }
    parts.push(
      end - start >= 2 ? `${values[start]}-${values[end]}` : values.slice(start, end + 1).join(',')
    );
    start = end + 1;
  }
  return parts.join(',');
};

const parseCron = (cron: string): Result<ParsedCron> => {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== FIELD_SPECS.length) {
    return {
      error: i18n.translate('xpack.synthetics.cronSchedule.error.fieldCount', {
        defaultMessage:
          'A cron expression has 5 fields: minute, hour, day of month, month and day of week, for example "0 9 * * 1-5".',
      }),
    };
  }
  const parsed: number[][] = [];
  for (let index = 0; index < FIELD_SPECS.length; index++) {
    const field = parseField(fields[index], FIELD_SPECS[index]);
    if (field.error !== undefined) {
      return { error: field.error };
    }
    parsed.push(field.value);
  }
  const [minutes, hours, daysOfMonth, months, daysOfWeek] = parsed;
  if (!isFull(daysOfMonth, 2) && !isFull(daysOfWeek, 4)) {
    return {
      error: i18n.translate('xpack.synthetics.cronSchedule.error.bothDays', {
        defaultMessage:
          'Restrict either the day of month or the day of week, not both. Cron engines disagree on what both means.',
      }),
    };
  }
  return {
    value: {
      minutes,
      hours,
      daysOfMonth,
      months,
      daysOfWeek,
      text: parsed.map((values, index) => formatSet(values, index)),
    },
  };
};

const unique = (values: number[]): number[] => [...new Set(values)].sort((a, b) => a - b);

// Keyed case-insensitively: Intl accepts any casing of a zone name, so caching the raw string would
// let one zone fill the cache with spellings. The valid names are a fixed set, which bounds it.
const formatters = new Map<string, Intl.DateTimeFormat>();

const getFormatter = (timezone: string): Intl.DateTimeFormat => {
  const key = timezone.toLowerCase();
  const cached = formatters.get(key);
  if (cached) {
    return cached;
  }
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  });
  formatters.set(key, formatter);
  return formatter;
};

export const isValidTimezone = (timezone: string): boolean => {
  try {
    getFormatter(timezone);
    return true;
  } catch (e) {
    return false;
  }
};

const getLocalParts = (timezone: string, atMs: number) => {
  const parts = getFormatter(timezone).formatToParts(new Date(atMs));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return {
    year: get('year'),
    month: get('month') - 1,
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
};

/** Offset of `timezone` from UTC, in minutes, at the given instant. */
export const getUtcOffsetMinutes = (timezone: string, atMs: number): number => {
  const { year, month, day, hour, minute, second } = getLocalParts(timezone, atMs);
  const asUtc = Date.UTC(year, month, day, hour, minute, second);
  // `asUtc` was built from whole seconds, drop the sub-second part of `atMs` to match.
  return Math.round((asUtc - Math.floor(atMs / 1000) * 1000) / MS_PER_MINUTE);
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

const getUnsupportedInTimezoneError = (timezone: string): string =>
  i18n.translate('xpack.synthetics.cronSchedule.error.unsupportedInTimezone', {
    defaultMessage:
      'This cron expression cannot run in {timezone}. Heartbeat evaluates cron in UTC, so outside UTC the minute and hour fields must be fixed times such as "30 9 * * 1-5", or every hour such as "*/15 * * * *".',
    values: { timezone },
  });

const getOffsetMinutes = (timezone: string, atMs: number): number =>
  timezone === DEFAULT_CRON_TIMEZONE ? 0 : getUtcOffsetMinutes(timezone, atMs);

/**
 * Rewrites a cron expression written in `timezone` to the UTC cron expression that runs at the same
 * instants while the time zone is `offset` minutes ahead of UTC.
 */
const convertToUtc = (parsed: ParsedCron, timezone: string, offset: number): Result<string> => {
  if (offset === 0) {
    return { value: parsed.text.join(' ') };
  }
  const { minutes, hours, daysOfMonth, months, daysOfWeek, text } = parsed;
  const unsupported = { error: getUnsupportedInTimezoneError(timezone) };
  const monthFieldsFull = isFull(daysOfMonth, 2) && isFull(months, 3);
  // When every day runs, a time that moves to the previous or next UTC day does not change the days.
  const everyDay = monthFieldsFull && isFull(daysOfWeek, 4);

  if (isFull(hours, 1)) {
    // Every hour: a shift of the clock only moves the minutes, as long as the days do not matter.
    if (!everyDay) {
      return unsupported;
    }
    if (offset % 60 === 0) {
      return { value: text.join(' ') };
    }
    const minuteShift = ((-offset % 60) + 60) % 60;
    const shifted = unique(minutes.map((minute) => (minute + minuteShift) % 60));
    return { value: `${formatSet(shifted, 0)} * * * *` };
  }

  let dayShift: number | undefined;
  const instants = new Set<number>();
  for (const hour of hours) {
    for (const minute of minutes) {
      const utcMinute = hour * 60 + minute - offset;
      const day = Math.floor(utcMinute / MINUTES_PER_DAY);
      if (!everyDay && dayShift !== undefined && day !== dayShift) {
        return unsupported;
      }
      dayShift = day;
      instants.add(utcMinute - day * MINUTES_PER_DAY);
    }
  }
  const utcMinutes = unique([...instants].map((instant) => instant % 60));
  const utcHours = unique([...instants].map((instant) => Math.floor(instant / 60)));
  // The shifted times have to be a full minutes x hours grid, or they are no longer independent.
  if (instants.size !== utcMinutes.length * utcHours.length) {
    return unsupported;
  }
  if (everyDay) {
    return { value: `${formatSet(utcMinutes, 0)} ${formatSet(utcHours, 1)} * * *` };
  }
  if (dayShift === 0) {
    return {
      value: [formatSet(utcMinutes, 0), formatSet(utcHours, 1), ...text.slice(2)].join(' '),
    };
  }
  if (!monthFieldsFull) {
    return unsupported;
  }
  const utcDaysOfWeek = unique(daysOfWeek.map((day) => (((day + (dayShift ?? 0)) % 7) + 7) % 7));
  return {
    value: `${formatSet(utcMinutes, 0)} ${formatSet(utcHours, 1)} * * ${formatSet(utcDaysOfWeek, 4)}`,
  };
};

const MONTHS_PER_YEAR = 12;

/** The UTC offsets `timezone` uses over the coming year, sampled monthly. Each DST period lasts longer. */
const getOffsetsOverAYear = (timezone: string, fromMs: number): number[] => {
  const { year, month } = getLocalParts(timezone, fromMs);
  const samples = [fromMs];
  for (let index = 1; index <= MONTHS_PER_YEAR; index++) {
    samples.push(Date.UTC(year, month + index, 15));
  }
  return unique(samples.map((atMs) => getOffsetMinutes(timezone, atMs)));
};

/**
 * The longest gap between two runs, in minutes, ignoring DST. The times within a day are the same on
 * every day that runs, so it is either a gap within a day, or the gap between the last run of one
 * run day and the first run of the next. Returns `undefined` when the schedule never runs.
 */
const getLongestGapMinutes = (
  parsed: ParsedCron,
  timezone: string,
  fromMs: number
): number | undefined => {
  const { minutes, hours, daysOfMonth, months, daysOfWeek } = parsed;
  const times = hours.flatMap((hour) => minutes.map((minute) => hour * 60 + minute));
  const span = times[times.length - 1] - times[0];
  let longest = 0;
  for (let index = 1; index < times.length; index++) {
    longest = Math.max(longest, times[index] - times[index - 1]);
  }
  const monthSet = new Set(months);
  const dayOfMonthSet = new Set(daysOfMonth);
  const dayOfWeekSet = new Set(daysOfWeek);
  const today = getLocalParts(timezone, fromMs);
  let previousRunDay: number | undefined;
  let runDays = 0;
  for (let dayOffset = 0; dayOffset < MAX_SEARCH_DAYS; dayOffset++) {
    const date = new Date(Date.UTC(today.year, today.month, today.day + dayOffset));
    if (
      !monthSet.has(date.getUTCMonth() + 1) ||
      !dayOfMonthSet.has(date.getUTCDate()) ||
      !dayOfWeekSet.has(date.getUTCDay())
    ) {
      continue;
    }
    runDays++;
    if (previousRunDay !== undefined) {
      longest = Math.max(longest, (dayOffset - previousRunDay) * MINUTES_PER_DAY - span);
    }
    previousRunDay = dayOffset;
  }
  if (runDays === 0) {
    return undefined;
  }
  // A single run day in the whole search, such as a 29th of February in a century year.
  return runDays === 1 ? MAX_SEARCH_DAYS * MINUTES_PER_DAY : longest;
};

/** Returns a message describing what is wrong with the schedule, or `undefined` when it is valid. */
export const getCronScheduleError = ({ cron, timezone }: CronSchedule): string | undefined => {
  if (!isValidTimezone(timezone)) {
    return i18n.translate('xpack.synthetics.cronSchedule.error.unknownTimezone', {
      defaultMessage:
        'Unknown time zone "{timezone}". Use an IANA time zone such as "Asia/Kolkata" or "UTC".',
      values: { timezone },
    });
  }
  const parsed = parseCron(cron);
  if (parsed.error !== undefined) {
    return parsed.error;
  }
  // The UTC offset changes with DST, so the expression has to convert at every offset of the year.
  const now = Date.now();
  for (const offset of getOffsetsOverAYear(timezone, now)) {
    const converted = convertToUtc(parsed.value, timezone, offset);
    if (converted.error !== undefined) {
      return converted.error;
    }
  }
  const longestGap = getLongestGapMinutes(parsed.value, timezone, now);
  if (longestGap === undefined) {
    return i18n.translate('xpack.synthetics.cronSchedule.error.neverRuns', {
      defaultMessage:
        'This cron expression never runs, for example because the day does not exist in that month.',
    });
  }
  // Alerting and the overview treat a monitor as missing after about one cadence without a run, and
  // look back that far for its last run, so the cadence is bounded like interval schedules are.
  if (longestGap > MAX_CRON_GAP_MINUTES) {
    return i18n.translate('xpack.synthetics.cronSchedule.error.tooSparse', {
      defaultMessage:
        'This cron expression leaves more than 7 days between runs. A cron schedule has to run at least once a week.',
    });
  }
  return undefined;
};

/**
 * The UTC cron expression Heartbeat evaluates. Heartbeat evaluates cron in its own scheduler time
 * zone, which is the host time zone unless `heartbeat.scheduler.location` is set, so a private
 * location host is expected to run in UTC.
 *
 * The expression uses the UTC offset of the time zone at `atMs`. It is not DST aware beyond that: the
 * private location sync task deploys it again after a DST change. Throws for an expression that
 * `getCronScheduleError` rejects.
 */
export const cronToUtcCron = (
  { cron, timezone }: CronSchedule,
  atMs: number = Date.now()
): string => {
  const parsed = parseCron(cron);
  const converted =
    parsed.error === undefined
      ? convertToUtc(parsed.value, timezone, getOffsetMinutes(timezone, atMs))
      : parsed;
  if (converted.error !== undefined) {
    throw new Error(converted.error);
  }
  return converted.value;
};

/** `cronToUtcCron`, or `undefined` for an expression that cannot be converted. */
export const tryCronToUtcCron = (
  schedule: CronSchedule,
  atMs: number = Date.now()
): string | undefined => {
  try {
    return cronToUtcCron(schedule, atMs);
  } catch (e) {
    return undefined;
  }
};

/**
 * Whether the UTC cron expression for `schedule` differs between two instants, as it does when a DST
 * change falls between them. An expression that cannot be converted counts as unchanged.
 */
export const hasUtcCronChanged = (
  schedule: CronSchedule,
  fromMs: number,
  toMs: number
): boolean => {
  const from = tryCronToUtcCron(schedule, fromMs);
  const to = tryCronToUtcCron(schedule, toMs);
  return from !== undefined && to !== undefined && from !== to;
};

const getOffsetName = (formatter: Intl.DateTimeFormat, atMs: number): string | undefined =>
  formatter.formatToParts(atMs).find(({ type }) => type === 'timeZoneName')?.value;

/** Whether the UTC offset of any time zone differs between two instants. */
export const haveUtcOffsetsChanged = (fromMs: number, toMs: number): boolean =>
  Intl.supportedValuesOf('timeZone').some((timezone) => {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      timeZoneName: 'longOffset',
    });
    return getOffsetName(formatter, fromMs) !== getOffsetName(formatter, toMs);
  });

/** The next `count` planned run times (epoch ms) strictly after `afterMs`. */
export const getNextCronRuns = (
  { cron, timezone }: CronSchedule,
  afterMs: number = Date.now(),
  count: number = 1
): number[] => {
  const parsed = parseCron(cron);
  if (parsed.error !== undefined || !isValidTimezone(timezone)) {
    return [];
  }
  const { minutes, hours, daysOfMonth, months, daysOfWeek } = parsed.value;
  const lastHour = Math.max(...hours);
  const lastMinute = Math.max(...minutes);
  const today = getLocalParts(timezone, afterMs);
  const runs: number[] = [];
  // Start a day early: the local date can be a day behind or ahead of the UTC date.
  for (let dayOffset = -1; dayOffset < MAX_SEARCH_DAYS && runs.length < count; dayOffset++) {
    const date = new Date(Date.UTC(today.year, today.month, today.day + dayOffset));
    if (
      !months.includes(date.getUTCMonth() + 1) ||
      !daysOfMonth.includes(date.getUTCDate()) ||
      !daysOfWeek.includes(date.getUTCDay())
    ) {
      continue;
    }
    const day = {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth(),
      day: date.getUTCDate(),
    };
    // Skip a day, then an hour, whose last run is already past, instead of converting every minute.
    if (zonedTimeToUtcMs(timezone, day, lastHour, lastMinute) <= afterMs) {
      continue;
    }
    for (const hour of hours) {
      if (zonedTimeToUtcMs(timezone, day, hour, lastMinute) <= afterMs) {
        continue;
      }
      for (const minute of minutes) {
        const run = zonedTimeToUtcMs(timezone, day, hour, minute);
        if (run > afterMs && !runs.includes(run)) {
          runs.push(run);
        }
      }
      if (runs.length >= count) {
        break;
      }
    }
  }
  return runs.sort((a, b) => a - b).slice(0, count);
};

/**
 * The cadence of the schedule, kept in `schedule.number`/`unit` for code that reads intervals: the
 * longest gap between runs, in minutes, so a quiet period such as a weekend is not taken for a
 * missed run. DST does not change it.
 */
export const cronToInterval = (
  { cron, timezone }: CronSchedule,
  atMs: number = Date.now()
): { number: string; unit: ScheduleUnit } => {
  const parsed = parseCron(cron);
  const longestGap =
    parsed.error === undefined && isValidTimezone(timezone)
      ? getLongestGapMinutes(parsed.value, timezone, atMs)
      : undefined;
  return { number: String(Math.max(1, longestGap ?? MINUTES_PER_DAY)), unit: ScheduleUnit.MINUTES };
};

/** Collapses repeated whitespace, so the same schedule is always stored the same way. */
/**
 * The time zone as the IANA database spells it, so `asia/kolkata` is stored as `Asia/Kolkata` and
 * matches the form's options. A name the database does not list is kept as given.
 */
export const normalizeTimezone = (timezone: string): string => {
  const lowerCased = timezone.toLowerCase();
  return moment.tz.names().find((name) => name.toLowerCase() === lowerCased) ?? timezone;
};

export const normalizeCron = (cron: string): string => cron.trim().split(/\s+/).join(' ');

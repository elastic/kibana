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
export const MAX_CRON_LENGTH = 100;
export const MAX_TIMEZONE_LENGTH = 64;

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

const MINUTES_PER_DAY = 24 * 60;
// Enough to reach a 29th of February from any date, and to see a few runs of a yearly schedule.
const MAX_SEARCH_DAYS = 366 * 8;
/** Cron schedules have to run at least once in this many minutes, see `getRunGapMinutes`. */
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

// Moment also accepts underscores in place of slashes. Only accept names from the picker.
const getTimezone = (timezone: string): moment.MomentZone | undefined => {
  const zone = moment.tz.zone(timezone);
  return zone?.name.toLowerCase() === timezone.toLowerCase() ? zone : undefined;
};

export const isValidTimezone = (timezone: string): boolean => Boolean(getTimezone(timezone));

const getUnsupportedInTimezoneError = (timezone: string): string =>
  i18n.translate('xpack.synthetics.cronSchedule.error.unsupportedInTimezone', {
    defaultMessage:
      'This cron expression cannot run in {timezone}. Heartbeat evaluates cron in UTC, so outside UTC the minute and hour fields must be fixed times such as "30 9 * * 1-5", or every hour such as "*/15 * * * *".',
    values: { timezone },
  });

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

/**
 * The shortest and longest gaps between two runs, in minutes, ignoring DST. The times within a day
 * are the same on every day that runs, so each is either a gap within a day, or a gap between the
 * last run of one run day and the first run of the next. Returns `undefined` when the schedule
 * never runs.
 */
const getRunGapMinutes = (
  parsed: ParsedCron,
  timezone: string,
  fromMs: number
): { shortest: number; longest: number } | undefined => {
  const { minutes, hours, daysOfMonth, months, daysOfWeek } = parsed;
  const times = hours.flatMap((hour) => minutes.map((minute) => hour * 60 + minute));
  const span = times[times.length - 1] - times[0];
  let shortest = Infinity;
  let longest = 0;
  for (let index = 1; index < times.length; index++) {
    shortest = Math.min(shortest, times[index] - times[index - 1]);
    longest = Math.max(longest, times[index] - times[index - 1]);
  }
  const monthSet = new Set(months);
  const dayOfMonthSet = new Set(daysOfMonth);
  const dayOfWeekSet = new Set(daysOfWeek);
  // Two weeks include every weekday gap, even when the start date falls between runs.
  const searchDays = isFull(months, 3) && isFull(daysOfMonth, 2) ? 14 : MAX_SEARCH_DAYS;
  const { years, months: month, date } = moment.tz(fromMs, timezone).toObject();
  let previousRunDay: number | undefined;
  let runDays = 0;
  for (let dayOffset = 0; dayOffset < searchDays; dayOffset++) {
    const runDate = new Date(Date.UTC(years, month, date + dayOffset));
    if (
      !monthSet.has(runDate.getUTCMonth() + 1) ||
      !dayOfMonthSet.has(runDate.getUTCDate()) ||
      !dayOfWeekSet.has(runDate.getUTCDay())
    ) {
      continue;
    }
    runDays++;
    if (previousRunDay !== undefined) {
      const gapBetweenDays = (dayOffset - previousRunDay) * MINUTES_PER_DAY - span;
      shortest = Math.min(shortest, gapBetweenDays);
      longest = Math.max(longest, gapBetweenDays);
    }
    previousRunDay = dayOffset;
  }
  if (runDays === 0) {
    return undefined;
  }
  // A single run day in the whole search, such as a 29th of February in a century year.
  const singleRunDayGap = MAX_SEARCH_DAYS * MINUTES_PER_DAY;
  return runDays === 1
    ? { shortest: Math.min(shortest, singleRunDayGap), longest: singleRunDayGap }
    : { shortest, longest };
};

interface ResolvedCronSchedule {
  schedule: CronSchedule & { number: string; unit: ScheduleUnit };
  utcCron: string;
  shortestGapMinutes: number;
  getNextRuns: (count: number) => number[];
}

/** Validates the schedule and derives its stored cadence, UTC expression and preview from one parse. */
export const resolveCronSchedule = (
  { cron, timezone }: CronSchedule,
  atMs: number = Date.now()
): Result<ResolvedCronSchedule> => {
  const zone = getTimezone(timezone);
  if (!zone) {
    return {
      error: i18n.translate('xpack.synthetics.cronSchedule.error.unknownTimezone', {
        defaultMessage:
          'Unknown time zone "{timezone}". Use an IANA time zone such as "Asia/Kolkata" or "UTC".',
        values: { timezone },
      }),
    };
  }
  const parsed = parseCron(cron);
  if (parsed.error !== undefined) {
    return parsed;
  }
  // MomentZone offsets are minutes west of UTC. Check each transition in the coming year.
  const currentOffset = -zone.utcOffset(atMs);
  const converted = convertToUtc(parsed.value, timezone, currentOffset);
  if (converted.error !== undefined) {
    return converted;
  }
  const end = moment.utc(atMs).add(1, 'year').valueOf();
  const offsets = new Set(
    zone.untils.filter((time) => time > atMs && time <= end).map((time) => -zone.utcOffset(time))
  );
  offsets.delete(currentOffset);
  for (const offset of offsets) {
    const other = convertToUtc(parsed.value, timezone, offset);
    if (other.error !== undefined) {
      return other;
    }
  }
  const gaps = getRunGapMinutes(parsed.value, zone.name, atMs);
  if (gaps === undefined) {
    return {
      error: i18n.translate('xpack.synthetics.cronSchedule.error.neverRuns', {
        defaultMessage:
          'This cron expression never runs, for example because the day does not exist in that month.',
      }),
    };
  }
  // Alerting and the overview treat a monitor as missing after about one cadence without a run, and
  // look back that far for its last run, so the cadence is bounded like interval schedules are.
  if (gaps.longest > MAX_CRON_GAP_MINUTES) {
    return {
      error: i18n.translate('xpack.synthetics.cronSchedule.error.tooSparse', {
        defaultMessage:
          'This cron expression leaves more than 7 days between runs. A cron schedule has to run at least once a week.',
      }),
    };
  }
  return {
    value: {
      schedule: {
        cron: normalizeCron(cron),
        timezone: zone.name,
        number: String(gaps.longest),
        unit: ScheduleUnit.MINUTES,
      },
      utcCron: converted.value,
      shortestGapMinutes: gaps.shortest,
      getNextRuns: (count) => findNextRuns(parsed.value, zone.name, atMs, count),
    },
  };
};

export const getCronScheduleError = (schedule: CronSchedule): string | undefined =>
  resolveCronSchedule(schedule).error;

/** Formats a stored schedule for Heartbeat using the schedule's UTC offset at deployment. */
export const cronToUtcCron = (
  { cron, timezone }: CronSchedule,
  atMs: number = Date.now()
): string => {
  const parsed = parseCron(cron);
  const zone = getTimezone(timezone);
  if (!zone) {
    throw new Error(`Unknown time zone: ${timezone}`);
  }
  const converted =
    parsed.error === undefined
      ? convertToUtc(parsed.value, timezone, -zone.utcOffset(atMs))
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
 * Every offset `zone` used from `fromMs` to `toMs`, the one at `toMs` first. Checking only the two
 * ends would miss a pair of changes that cancel out, such as the clocks going back and then forward.
 */
const getOffsetsBetween = (zone: moment.MomentZone, fromMs: number, toMs: number): number[] => {
  const offsets = [zone.utcOffset(toMs)];
  // The zone uses `offsets[i]` until `untils[i]`.
  zone.untils.forEach((until, index) => {
    if (until > fromMs && until <= toMs) {
      offsets.push(zone.offsets[index]);
    }
  });
  return offsets;
};

/**
 * Whether the UTC cron expression for `schedule` was different at some point between two instants
 * than it is at `toMs`, as it is when a DST change falls between them. A monitor deployed in that
 * time can then run at the wrong time. An expression that cannot be converted counts as unchanged.
 */
export const hasUtcCronChanged = (
  schedule: CronSchedule,
  fromMs: number,
  toMs: number
): boolean => {
  const { cron, timezone } = schedule;
  const zone = getTimezone(timezone);
  if (!zone) {
    return false;
  }
  const [current, ...earlier] = getOffsetsBetween(zone, fromMs, toMs);
  if (earlier.every((offset) => offset === current)) {
    return false;
  }
  const parsed = parseCron(cron);
  if (parsed.error !== undefined) {
    return false;
  }
  const toUtc = (offset: number) => convertToUtc(parsed.value, timezone, -offset).value;
  const to = toUtc(current);
  return (
    to !== undefined &&
    earlier.some((offset) => {
      const from = toUtc(offset);
      return from !== undefined && from !== to;
    })
  );
};

/** Whether any time zone changed its UTC offset between two instants. */
export const haveUtcOffsetsChanged = (fromMs: number, toMs: number): boolean =>
  moment.tz.names().some((name) => {
    const zone = moment.tz.zone(name);
    return zone !== null && new Set(getOffsetsBetween(zone, fromMs, toMs)).size > 1;
  });

/** The next `count` planned run times (epoch ms) strictly after `afterMs`. */
export const getNextCronRuns = (
  { cron, timezone }: CronSchedule,
  afterMs: number = Date.now(),
  count: number = 1
): number[] => {
  const parsed = parseCron(cron);
  return parsed.error === undefined && isValidTimezone(timezone)
    ? findNextRuns(parsed.value, timezone, afterMs, count)
    : [];
};

const findNextRuns = (
  { minutes, hours, daysOfMonth, months, daysOfWeek }: ParsedCron,
  scheduleTimezone: string,
  afterMs: number,
  count: number
): number[] => {
  const runsEveryHour =
    isFull(hours, 1) && isFull(daysOfMonth, 2) && isFull(months, 3) && isFull(daysOfWeek, 4);
  // Its UTC cron is the same, and also runs in the hour that repeats when clocks go back.
  const timezone =
    runsEveryHour && moment.tz(afterMs, scheduleTimezone).utcOffset() % 60 === 0
      ? DEFAULT_CRON_TIMEZONE
      : scheduleTimezone;
  const after = moment.tz(afterMs, timezone);
  const day = after.clone().startOf('day');
  const runs: number[] = [];
  for (let index = 0; index < MAX_SEARCH_DAYS && runs.length < count; index++) {
    if (index > 0) {
      day.add(1, 'day');
    }
    if (
      !months.includes(day.month() + 1) ||
      !daysOfMonth.includes(day.date()) ||
      !daysOfWeek.includes(day.day())
    ) {
      continue;
    }
    for (const hour of hours) {
      if (index === 0 && hour < after.hour()) {
        continue;
      }
      for (const minute of minutes) {
        if (index === 0 && hour === after.hour() && minute <= after.minute()) {
          continue;
        }
        const run = moment.tz([day.year(), day.month(), day.date(), hour, minute], timezone);
        // Skip nonexistent wall times. Moment chooses the first occurrence of a repeated time.
        if (run.hour() === hour && run.minute() === minute && run.valueOf() > afterMs) {
          runs.push(run.valueOf());
          if (runs.length === count) {
            return runs;
          }
        }
      }
    }
  }
  return runs;
};

export const normalizeCron = (cron: string): string => cron.trim().split(/\s+/).join(' ');

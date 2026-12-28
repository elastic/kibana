/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Frequency } from '@kbn/rrule';
import type { Rrule } from '@kbn/response-ops-scheduling-types';

const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const MINUTES_PER_DAY = HOURS_PER_DAY * MINUTES_PER_HOUR;
const MINUTES_PER_WEEK = 7 * MINUTES_PER_DAY;
const MINUTES_PER_MONTH = (365.25 / 12) * MINUTES_PER_DAY;

// Ordinal weekdays like `+1MO` or `-1FR`, as opposed to plain ones like `MO`
const ORDINAL_WEEKDAY_REGEX = /^[+-]?\d/;

const countOrOne = (values?: unknown[]) => (values?.length ? values.length : 1);

// How many months a year have each day: 29 is missing in February 3 years out of 4, 30 in
// February and 31 in the 5 months with 30 days. @kbn/rrule skips the months without the day.
const getMonthsWithDay = (day: number) => {
  if (day === 31) return 7;
  if (day === 30) return 11;
  if (day === 29) return 11.25;
  return 12;
};

// Average number of days per month a bymonthday list runs on. With an interval over 1 the rule
// only visits some months, which may all have the day, so every day counts as a full one.
const getMonthDaysPerMonth = (interval: number, bymonthday?: number[]) => {
  if (!bymonthday?.length) {
    return 1;
  }
  const days = [...new Set(bymonthday)];
  return interval === 1
    ? days.reduce((total, day) => total + getMonthsWithDay(day) / 12, 0)
    : days.length;
};

const getRunsPerDay = ({ byhour, byminute }: { byhour?: number[]; byminute?: number[] }) => {
  // Without byhour, a byminute repeats in every hour of the day
  const hours = byhour?.length ? byhour.length : byminute?.length ? HOURS_PER_DAY : 1;
  return hours * countOrOne(byminute);
};

/**
 * Returns the average number of runs per minute of an rrule, like an interval schedule counts
 * 1 run per interval. It's computed from the rrule parts, without expanding the occurrences, and
 * follows how @kbn/rrule (used by Task Manager) expands them, so it counts the real task runs.
 */
export const getRruleFrequency = (rrule: Rrule): number => {
  const interval = rrule.interval > 0 ? rrule.interval : 1;
  const runsPerDay = getRunsPerDay(rrule);
  const weekdays = rrule.byweekday ?? [];
  const ordinalWeekdays = weekdays.filter((weekday) => ORDINAL_WEEKDAY_REGEX.test(weekday));
  const runsPerWeek = (days: number) => (days * runsPerDay) / (MINUTES_PER_WEEK * interval);

  switch (rrule.freq) {
    case Frequency.HOURLY:
      return countOrOne(rrule.byminute) / (MINUTES_PER_HOUR * interval);
    case Frequency.DAILY:
      // With byweekday, @kbn/rrule runs a daily rrule like a weekly one
      return weekdays.length
        ? runsPerWeek(new Set(weekdays).size)
        : runsPerDay / (MINUTES_PER_DAY * interval);
    case Frequency.WEEKLY:
      return runsPerWeek(countOrOne(weekdays));
    case Frequency.MONTHLY:
      // Ordinal weekdays replace the month days, one day per ordinal weekday
      if (ordinalWeekdays.length) {
        return (ordinalWeekdays.length * runsPerDay) / (MINUTES_PER_MONTH * interval);
      }
      // With plain weekdays, @kbn/rrule runs a monthly rrule like a weekly one, ignoring bymonthday
      if (weekdays.length) {
        return runsPerWeek(new Set(weekdays).size);
      }
      return (
        (getMonthDaysPerMonth(interval, rrule.bymonthday) * runsPerDay) /
        (MINUTES_PER_MONTH * interval)
      );
    default:
      return 0;
  }
};

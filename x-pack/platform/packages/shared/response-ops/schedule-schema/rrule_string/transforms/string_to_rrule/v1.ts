/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RRuleTemporal, type RRuleResolvedOptions } from 'rrule-temporal';
import { Frequency } from '@kbn/rrule';
import type { Rrule } from '@kbn/response-ops-scheduling-types';
import {
  RRULE_STRING_FREQUENCIES,
  getRruleStringPlaceholderDtstart,
  type RruleStringFrequency,
} from '../../constants';

export type ParseRruleStringResult =
  | { rrule: Rrule; error?: never }
  | { rrule?: never; error: string };

// Only used to know whether to store the dtstart, rrule-temporal parses the line itself
const DTSTART_LINE_REGEX = /^\s*DTSTART[:;]/im;
const RRULE_PREFIX_REGEX = /^RRULE:/i;
const TZID_PART_PREFIX = 'TZID=';
const ORDINAL_WEEKDAY_REGEX = /^[+-]?\d/;
// Same order @kbn/rrule sorts BYDAY weekdays in (week starting on Monday)
const WEEKDAY_ORDER = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];

class RruleStringError extends Error {}

const isValidTimeZone = (tzid: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tzid });
    return true;
  } catch {
    return false;
  }
};

/**
 * rrule-temporal ignores a TZID in the RRULE line. Rules without a DTSTART are serialized with one,
 * so read it to keep their timezone. The line can have the RRULE: prefix or not, and TZID can be
 * in any position.
 */
const getRruleLineTzid = (value: string): string | undefined => {
  for (const line of value.split('\n')) {
    const tzidPart = line
      .trim()
      .replace(RRULE_PREFIX_REGEX, '')
      .split(';')
      .find((part) => part.toUpperCase().startsWith(TZID_PART_PREFIX));
    if (tzidPart !== undefined) {
      return tzidPart.slice(TZID_PART_PREFIX.length).trim() || undefined;
    }
  }
};

const isRruleStringFrequency = (value: string): value is RruleStringFrequency =>
  value in RRULE_STRING_FREQUENCIES;

const parseWithLibrary = (value: string, hasDtstart: boolean): RRuleTemporal => {
  const tzid = hasDtstart ? undefined : getRruleLineTzid(value);
  // Without this check the library reports an invalid TZID as an invalid dtstart
  if (tzid && !isValidTimeZone(tzid)) {
    throw new RruleStringError(`Invalid TZID "${tzid}"`);
  }
  try {
    // A DTSTART in the string takes precedence over the placeholder
    return new RRuleTemporal({
      rruleString: value,
      dtstart: getRruleStringPlaceholderDtstart(tzid),
      strict: true,
    });
  } catch (error) {
    throw new RruleStringError(error instanceof Error ? error.message : String(error));
  }
};

// The task manager schema needs an explicit sign on BYDAY ordinals
const normalizeWeekday = (weekday: string) =>
  /^\d/.test(weekday) ? `+${weekday.toUpperCase()}` : weekday.toUpperCase();

const getWeekdayOrder = (weekday: string) => WEEKDAY_ORDER.indexOf(weekday.slice(-2));

/**
 * @kbn/rrule sorts the BYDAY weekdays but keeps the ordinals in their original order,
 * so sort the pairs the same way to keep each ordinal with its weekday.
 */
const toTaskManagerWeekdays = (byDay: string[]) =>
  byDay.map(normalizeWeekday).sort((a, b) => getWeekdayOrder(a) - getWeekdayOrder(b));

/**
 * Converts the rule parsed by rrule-temporal into the rrule shape task manager schedules with.
 * Drops the placeholder dtstart when the string had no DTSTART, and the parts each frequency doesn't support.
 */
const toTaskManagerRrule = (
  { freq, interval, tzid, dtstart, byDay, byHour, byMinute, byMonthDay }: RRuleResolvedOptions,
  hasDtstart: boolean
): Rrule => {
  // Rules only support a subset of the frequencies
  if (!isRruleStringFrequency(freq)) {
    throw new RruleStringError(
      `Unsupported FREQ "${freq}". Supported values: ${Object.keys(RRULE_STRING_FREQUENCIES).join(
        ', '
      )}`
    );
  }

  const common = {
    // The library always sets these, but its types mark them as optional
    interval: interval ?? 1,
    tzid: tzid ?? dtstart.timeZoneId,
    ...(hasDtstart ? { dtstart: new Date(dtstart.epochMilliseconds).toISOString() } : {}),
  };
  const byminute = byMinute?.length ? { byminute: byMinute } : {};
  const byhour = byHour?.length ? { byhour: byHour } : {};
  const byweekday = byDay?.length ? { byweekday: toTaskManagerWeekdays(byDay) } : {};

  // @kbn/rrule runs DAILY and MONTHLY rules with plain BYDAY weekdays as WEEKLY rules,
  // so it would count the interval in weeks
  const isRunAsWeekly =
    byDay !== undefined &&
    byDay.length > 0 &&
    (freq === 'DAILY' ||
      (freq === 'MONTHLY' && !byDay.some((weekday) => ORDINAL_WEEKDAY_REGEX.test(weekday))));
  if (isRunAsWeekly && common.interval > 1) {
    throw new RruleStringError(
      `INTERVAL greater than 1 is not supported with FREQ=${freq} and BYDAY`
    );
  }

  switch (freq) {
    case 'MONTHLY':
      return {
        ...common,
        freq: Frequency.MONTHLY,
        ...(byMonthDay?.length ? { bymonthday: byMonthDay } : {}),
        ...byweekday,
        ...byhour,
        ...byminute,
      };
    case 'WEEKLY':
      return { ...common, freq: Frequency.WEEKLY, ...byweekday, ...byhour, ...byminute };
    case 'DAILY':
      return { ...common, freq: Frequency.DAILY, ...byweekday, ...byhour, ...byminute };
    case 'HOURLY':
      return { ...common, freq: Frequency.HOURLY, ...byminute };
  }
};

const parse = (value: string): Rrule => {
  const hasDtstart = DTSTART_LINE_REGEX.test(value);
  return toTaskManagerRrule(parseWithLibrary(value, hasDtstart).options(), hasDtstart);
};

/**
 * Parses an RFC 5545 style rrule string (optional DTSTART line plus an RRULE line) into a rule schedule rrule.
 */
export const parseRruleString = (value: string): ParseRruleStringResult => {
  try {
    return { rrule: parse(value) };
  } catch (error) {
    if (error instanceof RruleStringError) {
      return { error: error.message };
    }
    throw error;
  }
};

/**
 * Transforms a valid rrule string into a rule schedule rrule. Throws if the string is invalid.
 */
export const transformRruleStringToRrule = (value: string): Rrule => {
  const { rrule, error } = parseRruleString(value);
  if (error !== undefined) {
    throw new Error(`Invalid rrule schedule: ${error}`);
  }
  return rrule;
};

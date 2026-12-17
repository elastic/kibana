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
// rrule-temporal ignores a TZID in the RRULE line. Rules without a DTSTART are serialized with one,
// so read it to keep their timezone. The line can have the RRULE: prefix or not, and TZID can be
// in any position.
const RRULE_TZID_REGEX = /^\s*(?:RRULE:)?(?:.*;)?TZID=([^;\s]+)/im;

class RruleStringError extends Error {}

const isValidTimeZone = (tzid: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tzid });
    return true;
  } catch {
    return false;
  }
};

const isRruleStringFrequency = (value: string): value is RruleStringFrequency =>
  value in RRULE_STRING_FREQUENCIES;

const parseWithLibrary = (value: string, hasDtstart: boolean): RRuleTemporal => {
  const tzid = hasDtstart ? undefined : value.match(RRULE_TZID_REGEX)?.[1];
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
  const byweekday = byDay?.length ? { byweekday: byDay.map(normalizeWeekday) } : {};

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

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment-timezone';
import type { ChangeUnit } from '../../../common/negligible_change';
import type { MeasureUnit, ScorecardPeriod } from '../../../common/types/scorecard';

/**
 * The number and period formats of the scorecard, shared by the email summary and the PDF so one
 * value reads the same in both. The PDF's standard fonts only encode Latin-1, so it asks for
 * `ascii`: a hyphen where the email has the en dash and the minus sign.
 */
export interface FormatOptions {
  ascii?: boolean;
}

/** What stands for a value that is not known. */
export const noValue = ({ ascii = false }: FormatOptions = {}): string => (ascii ? '-' : '–');

export const formatMeasureValue = (
  unit: MeasureUnit,
  value: number | null,
  options: FormatOptions = {}
): string => {
  if (value === null) {
    return noValue(options);
  }
  switch (unit) {
    case 'count':
      return Math.round(value).toLocaleString('en-US');
    case 'ms':
      return value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${Math.round(value)} ms`;
    case 'score':
      return value.toFixed(3);
    case 'rate':
      return value.toFixed(1);
    case 'ratio':
      return `${(value * 100).toFixed(2)}%`;
  }
};

/** A change signed and in its unit: a share's change is the difference of both shares, in percentage points. */
export const formatSignedDelta = (
  change: number,
  changeUnit: ChangeUnit,
  { ascii = false }: FormatOptions = {}
): string => {
  const suffix = changeUnit === 'percentagePoints' ? ' pp' : '%';
  const amount = Math.abs(change * 100).toFixed(1);
  if (Number(amount) === 0) {
    return `0.0${suffix}`;
  }
  const minus = ascii ? '-' : '−';
  return `${change > 0 ? '+' : minus}${amount}${suffix}`;
};

const UTC_OFFSET = /^[+-]\d{2}:\d{2}$/;

/** A moment in the time zone: a moment-timezone name, or a UTC offset like `+05:30`. */
const inTimeZone = (timestamp: number, timeZone: string): moment.Moment =>
  UTC_OFFSET.test(timeZone)
    ? moment.utc(timestamp).utcOffset(timeZone)
    : moment.tz(timestamp, timeZone);

/** A day as `2026-11-16` in the time zone. */
const formatDay = (timestamp: number, timeZone: string): string =>
  inTimeZone(timestamp, timeZone).format('YYYY-MM-DD');

/**
 * A period as its first and last day in the time zone, like `2026-11-09 – 2026-11-15`. Periods are
 * half-open `[start, end)`, so the end steps back 1 ms to show the last day that is in it.
 */
export const formatReportPeriod = (
  { start, end }: ScorecardPeriod,
  timeZone: string,
  options: FormatOptions = {}
): string => {
  const startDay = formatDay(start, timeZone);
  const endDay = formatDay(Math.max(start, end - 1), timeZone);
  return startDay === endDay ? startDay : `${startDay} ${options.ascii ? '-' : '–'} ${endDay}`;
};

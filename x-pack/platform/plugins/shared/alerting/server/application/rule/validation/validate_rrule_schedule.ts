/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { Frequency } from '@kbn/rrule';
import type { Rrule } from '@kbn/response-ops-scheduling-types';

// RFC 5545 uses signed 32 bit integers
const MAX_INTERVAL = 2_147_483_647;
const ORDINAL_WEEKDAY_REGEX = /^[+-]\d/;

const hasDuplicates = (values?: Array<string | number>) =>
  values !== undefined && new Set(values).size !== values.length;

/**
 * Rejects the rrule schedules task manager can't run as intended.
 */
export const validateRruleSchedule = ({ rrule }: { rrule: Rrule }): string | undefined => {
  const { freq, interval, byweekday, byhour, byminute, bymonthday } = rrule;

  if (interval > MAX_INTERVAL) {
    return `rRule interval must be at most ${MAX_INTERVAL}`;
  }

  const duplicatedList = (
    [
      ['byweekday', byweekday],
      ['byhour', byhour],
      ['byminute', byminute],
      ['bymonthday', bymonthday],
    ] as const
  ).find(([, values]) => hasDuplicates(values));
  if (duplicatedList) {
    return `rRule ${duplicatedList[0]} cannot have duplicate values`;
  }

  // Task manager runs these every hour instead of once a day
  if (freq !== Frequency.HOURLY && byminute?.length && !byhour?.length) {
    return 'rRule byminute requires byhour';
  }

  // Task manager mixes up the ordinals of plain and ordinal weekdays
  if (byweekday?.length) {
    const ordinalCount = byweekday.filter((weekday) => ORDINAL_WEEKDAY_REGEX.test(weekday)).length;
    if (ordinalCount > 0 && ordinalCount < byweekday.length) {
      return 'rRule byweekday cannot mix plain and ordinal weekdays';
    }
  }

  // Task manager ignores bymonthday when byweekday is set
  if (bymonthday?.length && byweekday?.length) {
    return 'rRule bymonthday and byweekday cannot be used together';
  }
};

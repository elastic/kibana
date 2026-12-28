/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment-timezone';
import { Frequency } from '@kbn/rrule';
import type { Rrule } from '@kbn/response-ops-scheduling-types';
import { RRULE_START_FORMAT } from '../../constants';
import type { RruleExpression } from '../../types';

const FREQUENCY_NAMES: Record<Rrule['freq'], string> = {
  [Frequency.MONTHLY]: 'MONTHLY',
  [Frequency.WEEKLY]: 'WEEKLY',
  [Frequency.DAILY]: 'DAILY',
  [Frequency.HOURLY]: 'HOURLY',
};

const toPart = (name: string, values?: Array<string | number>) =>
  values?.length ? `${name}=${values.join(',')}` : undefined;

/**
 * Transforms a rule schedule rrule into its public API shape: an RFC 5545 RRULE value, the start
 * date in the rule timezone and the timezone.
 */
export const transformRruleToRruleExpression = (rrule: Rrule): RruleExpression => {
  const { freq, interval, tzid, dtstart, byweekday, byhour, byminute, bymonthday } = rrule;

  const expression = [
    `FREQ=${FREQUENCY_NAMES[freq]}`,
    interval > 1 ? `INTERVAL=${interval}` : undefined,
    toPart('BYMONTHDAY', bymonthday),
    toPart('BYDAY', byweekday),
    toPart('BYHOUR', byhour),
    toPart('BYMINUTE', byminute),
  ]
    .filter((part) => part !== undefined)
    .join(';');

  return {
    expression,
    ...(dtstart ? { start: moment.tz(dtstart, tzid).format(RRULE_START_FORMAT) } : {}),
    timezone: tzid,
  };
};

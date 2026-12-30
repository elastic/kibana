/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment-timezone';

/**
 * The time of day a session started, in the user's time zone and locale; the day goes before it
 * for one that did not start today, as a list over days would otherwise repeat its times.
 */
export const formatStartTime = (
  date: string | number,
  timeZone: string,
  now: number = Date.now()
): string => {
  const start = moment(date).tz(timeZone);
  return start.isSame(moment(now).tz(timeZone), 'day')
    ? start.format('LTS')
    : start.format('MMM D, LTS');
};

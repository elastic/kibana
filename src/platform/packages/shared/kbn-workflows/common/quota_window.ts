/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  type DateRounding,
  ianaTimeZone,
  nextBucketKey,
  roundToBucketKey,
} from '@kbn/es-date-rounding';
import { isValidDuration, parseDuration } from './utils/duration/duration';

const DAY_MS = 86_400_000;

/** Parse calendar units separately so a fixed duration of 24 hours cannot stand for a day. */
export const parseQuotaWindow = (window: string): DateRounding | undefined => {
  if (window === '1d' || window === '1w') {
    return { kind: 'calendar', unit: window === '1d' ? 'day' : 'isoWeek', amount: 1 };
  }
  if (!isValidDuration(window)) {
    return;
  }
  const widthMs = parseDuration(window);
  if (widthMs > 0 && widthMs < DAY_MS && DAY_MS % widthMs === 0) {
    return { kind: 'fixed', widthMs };
  }
};

/** Return the inclusive start and exclusive reset of the current local quota window. */
export const getQuotaWindow = (
  window: string,
  timezone: string | undefined,
  now: Date
): { start: string; resetsAt: string } => {
  const rounding = parseQuotaWindow(window);
  if (!rounding) {
    throw new Error(`Invalid quota window: ${window}`);
  }
  const zone = ianaTimeZone(timezone ?? 'UTC');
  const timestamp = now.getTime();
  return {
    start: new Date(roundToBucketKey(timestamp, rounding, zone)).toISOString(),
    resetsAt: new Date(nextBucketKey(timestamp, rounding, zone)).toISOString(),
  };
};

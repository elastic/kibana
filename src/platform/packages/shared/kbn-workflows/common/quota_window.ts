/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isValidDuration, parseDuration } from './utils/duration/duration';

const MIN_WINDOW_MS = 60_000;
const DAY_MS = 86_400_000;

/** Return the window length in milliseconds for a supported UTC window. */
export const parseQuotaWindow = (window: string): number | undefined => {
  if (!isValidDuration(window)) {
    return;
  }
  const widthMs = parseDuration(window);
  if (
    window === '1d' ||
    window === '1w' ||
    (widthMs >= MIN_WINDOW_MS && widthMs < DAY_MS && DAY_MS % widthMs === 0)
  ) {
    return widthMs;
  }
};

/** Return the inclusive start and exclusive reset of the current UTC quota window. */
export const getQuotaWindow = (window: string, now: Date): { start: string; resetsAt: string } => {
  const widthMs = parseQuotaWindow(window);
  if (!widthMs) {
    throw new Error(`Invalid quota window: ${window}`);
  }
  // Daily and shorter windows align with the Unix epoch. ISO weeks start on Monday.
  const anchor = window === '1w' ? Date.UTC(1970, 0, 5) : 0;
  const start = anchor + Math.floor((now.getTime() - anchor) / widthMs) * widthMs;
  return {
    start: new Date(start).toISOString(),
    resetsAt: new Date(start + widthMs).toISOString(),
  };
};

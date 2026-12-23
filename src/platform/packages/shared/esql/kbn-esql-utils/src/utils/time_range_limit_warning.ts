/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const TIME_RANGE_LIMIT_WARNING =
  /METRICS_INFO and TS_INFO are limited to the most recent \[([^\]]+)\]/;

const DEFAULT_ROW_LIMIT_WARNING = /"No limit defined, adding default limit of \[\d+\]"/g;

/** Interval Elasticsearch narrowed a METRICS_INFO lookup to, such as "1d". */
export const getTimeRangeLimitPeriod = (warning?: string): string | undefined =>
  warning?.match(TIME_RANGE_LIMIT_WARNING)?.[1];

/** Header text for the time-range limit warning, without the default row-limit warning. */
export const getTimeRangeLimitWarning = (warning?: string): string | undefined => {
  if (!warning || !getTimeRangeLimitPeriod(warning)) {
    return undefined;
  }
  return warning.replace(DEFAULT_ROW_LIMIT_WARNING, '');
};

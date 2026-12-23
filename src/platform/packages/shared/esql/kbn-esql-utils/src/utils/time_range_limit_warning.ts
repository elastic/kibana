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

/** Interval Elasticsearch narrowed a METRICS_INFO lookup to, such as "1d". */
export const getTimeRangeLimitPeriod = (warning?: string): string | undefined =>
  warning?.match(TIME_RANGE_LIMIT_WARNING)?.[1];

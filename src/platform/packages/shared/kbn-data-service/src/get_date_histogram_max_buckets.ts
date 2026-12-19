/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { UI_SETTINGS } from './constants';
import type { GetConfigFn } from './types';

/** Maximum number of buckets of an auto date histogram, unless `histogram:barTarget` is higher. */
export const DEFAULT_DATE_HISTOGRAM_MAX_BUCKETS = 100;

/**
 * Maximum number of buckets of an "at most N" auto date histogram, the N of ES|QL `BUCKET` and
 * `TBUCKET`: `histogram:barTarget` when it is an integer above 100, otherwise 100.
 */
export function getDateHistogramMaxBuckets(getConfig: GetConfigFn): number {
  const barTarget = getConfig<unknown>(UI_SETTINGS.HISTOGRAM_BAR_TARGET);
  if (typeof barTarget !== 'number' || !Number.isInteger(barTarget)) {
    return DEFAULT_DATE_HISTOGRAM_MAX_BUCKETS;
  }
  return Math.max(DEFAULT_DATE_HISTOGRAM_MAX_BUCKETS, barTarget);
}

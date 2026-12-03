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

/** Fewest buckets an "at most N" auto date histogram is allowed, whatever `histogram:barTarget` says. */
export const MIN_AUTO_DATE_MAX_BUCKETS = 100;

/**
 * Maximum number of buckets of an "at most N" auto date histogram, the N of ES|QL `BUCKET` and
 * `TBUCKET`: `histogram:barTarget` when it is an integer above 100, otherwise 100.
 */
export function getAutoDateMaxBuckets(getConfig: GetConfigFn): number {
  const barTarget = getConfig<unknown>(UI_SETTINGS.HISTOGRAM_BAR_TARGET);
  return typeof barTarget === 'number' &&
    Number.isInteger(barTarget) &&
    barTarget > MIN_AUTO_DATE_MAX_BUCKETS
    ? barTarget
    : MIN_AUTO_DATE_MAX_BUCKETS;
}

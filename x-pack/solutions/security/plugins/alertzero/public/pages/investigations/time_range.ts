/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import dateMath from '@kbn/datemath';
import { DEFAULT_INVESTIGATIONS_HISTOGRAM_BUCKETS } from '@kbn/agentic-investigations-plugin/common/investigations/constants';

const HOUR_MS = 60 * 60 * 1000;

/** A creation-time range as epoch milliseconds. */
export interface ResolvedTimeRange {
  from: number;
  to: number;
}

/** Resolves the queue's date math bounds against `now`. Undefined when they do not form a range. */
export const resolveTimeRange = (
  createdFrom: string,
  createdTo: string,
  now: Date = new Date()
): ResolvedTimeRange | undefined => {
  const from = dateMath.parse(createdFrom, { forceNow: now });
  const to = dateMath.parse(createdTo, { forceNow: now, roundUp: true });
  if (!from?.isValid() || !to?.isValid() || to.valueOf() <= from.valueOf()) {
    return undefined;
  }
  return { from: from.valueOf(), to: to.valueOf() };
};

/**
 * How many buckets the count chart asks for: one per hour for ranges of up to two days, and the
 * default otherwise.
 */
export const getHistogramBucketCount = (
  createdFrom: string,
  createdTo: string,
  now: Date = new Date()
): number => {
  const range = resolveTimeRange(createdFrom, createdTo, now);
  if (!range) {
    return DEFAULT_INVESTIGATIONS_HISTOGRAM_BUCKETS;
  }
  const hours = Math.ceil((range.to - range.from) / HOUR_MS);
  return Math.min(Math.max(hours, 1), DEFAULT_INVESTIGATIONS_HISTOGRAM_BUCKETS);
};

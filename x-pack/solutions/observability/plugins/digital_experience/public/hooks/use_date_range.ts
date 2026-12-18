/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getDateRange } from '@kbn/timerange';
import { useTimeRange } from './use_time_range';

/** When the time range starts and ends, in milliseconds; now for a range that isn't valid. */
export const useDateRange = (): { start: number; end: number } => {
  const { timeRange } = useTimeRange();
  try {
    const { startDate, endDate } = getDateRange({
      from: timeRange.rangeFrom,
      to: timeRange.rangeTo,
    });
    return { start: startDate, end: endDate };
  } catch {
    const now = Date.now();
    return { start: now, end: now };
  }
};

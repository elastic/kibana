/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment-timezone';
import { calculateAuto } from '@kbn/calculate-auto';
import type { HistogramInterval } from './types/applications';

/** About how many buckets a chart splits its time range into; the width follows the range. */
export const TARGET_BUCKETS = 50;

const CALENDAR_UNITS: ReadonlyArray<HistogramInterval['unit']> = ['d', 'w', 'M', 'y'];

/** A calendar day, week, month or year when the auto interval is exactly one, seconds below. */
export const getHistogramInterval = (start: number, end: number): HistogramInterval => {
  const interval = calculateAuto.near(TARGET_BUCKETS, moment.duration(end - start));
  const calendarUnit = CALENDAR_UNITS.find(
    (unit) => interval?.asMilliseconds() === moment.duration(1, unit).asMilliseconds()
  );

  if (calendarUnit) {
    return { value: 1, unit: calendarUnit };
  }

  return { value: Math.max(Math.round(interval?.asSeconds() ?? 0), 1), unit: 's' };
};

/** Below 12 hours, too many sessions cross bucket boundaries to rely on their start times. */
export const supportsSessionTrends = ({ unit, value }: HistogramInterval): boolean =>
  unit !== 's' || value >= 12 * 60 * 60;

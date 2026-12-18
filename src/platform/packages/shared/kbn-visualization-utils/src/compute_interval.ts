/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IUiSettingsClient } from '@kbn/core/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import { getDateHistogramMaxBuckets, UI_SETTINGS } from '@kbn/data-plugin/common';
import { ianaTimeZoneOrUtc, pickDateRounding } from '@kbn/es-date-rounding';
import type { TimeRange } from '@kbn/es-query';

const ESQL_UNITS: Readonly<Record<string, string>> = {
  ms: 'millisecond',
  s: 'second',
  m: 'minute',
  h: 'hour',
  d: 'day',
  w: 'week',
  M: 'month',
  y: 'year',
};

const FALLBACK_INTERVAL = '1 second';

/**
 * Bucket span for an ES|QL `BUCKET` over `timeRange`, such as `3 hour` or `1 week`: the finest
 * interval with at most `max(100, histogram:barTarget)` buckets in `dateFormat:tz`, the same one an
 * auto date histogram in Lens picks. ES|QL builds the same rounding from the span: `1 day` and
 * `1 week` are calendar units, hours and below are fixed widths.
 */
export const computeInterval = (
  timeRange: TimeRange,
  data: DataPublicPluginStart,
  uiSettings: IUiSettingsClient
): string => {
  const bounds = data.query.timefilter.timefilter.calculateBounds(timeRange);
  const from = bounds.min?.valueOf();
  const to = bounds.max?.valueOf();
  if (from === undefined || to === undefined || !(from < to)) {
    return FALLBACK_INTERVAL;
  }
  const { expression } = pickDateRounding(
    getDateHistogramMaxBuckets((key) => uiSettings.get(key)),
    {
      from,
      to,
      timeZone: ianaTimeZoneOrUtc(uiSettings.get(UI_SETTINGS.DATEFORMAT_TZ)),
    }
  );
  const [, value, unit] = /^(\d+)(ms|s|m|h|d|w|M|y)$/.exec(expression) ?? [];
  return value && unit ? `${value} ${ESQL_UNITS[unit]}` : FALLBACK_INTERVAL;
};

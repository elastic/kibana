/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import moment from 'moment';
import type { TimeBucketsInterval } from '../buckets/lib/time_buckets/time_buckets';
import { UI_SETTINGS } from '../../../constants';
import type { TimeRange } from '../../../query';
import { TimeBuckets } from '../buckets/lib/time_buckets';
import { toAbsoluteDates } from './date_interval_utils';
import { autoInterval } from '../buckets/_interval_options';

/**
 * The returned function picks the interval of a date histogram over `range`. Pass `timeZone` when
 * the histogram aligns its buckets in a zone other than `dateFormat:tz`, for example a field that
 * forces UTC or a rollup time zone.
 */
export function getCalculateAutoTimeExpression(getConfig: (key: string) => any) {
  function calculateAutoTimeExpression(range: TimeRange): string | undefined;
  function calculateAutoTimeExpression(
    range: TimeRange,
    interval: string,
    asExpression?: true,
    timeZone?: string
  ): string | undefined;
  function calculateAutoTimeExpression(
    range: TimeRange,
    interval: string,
    asExpression: false,
    timeZone?: string
  ): TimeBucketsInterval | undefined;
  function calculateAutoTimeExpression(
    range: TimeRange,
    interval?: string,
    asExpression?: boolean,
    timeZone?: string
  ): string | TimeBucketsInterval | undefined;

  function calculateAutoTimeExpression(
    range: TimeRange,
    interval: string = autoInterval,
    asExpression: boolean = true,
    timeZone?: string
  ): string | TimeBucketsInterval | undefined {
    const dates = toAbsoluteDates(range);
    if (!dates) {
      return;
    }

    const buckets = new TimeBuckets({
      'histogram:maxBars': getConfig(UI_SETTINGS.HISTOGRAM_MAX_BARS),
      'histogram:barTarget': getConfig(UI_SETTINGS.HISTOGRAM_BAR_TARGET),
      dateFormat: getConfig('dateFormat'),
      'dateFormat:scaled': getConfig('dateFormat:scaled'),
      'dateFormat:tz': timeZone ?? getConfig(UI_SETTINGS.DATEFORMAT_TZ),
    });

    buckets.setInterval(interval);
    buckets.setBounds({
      min: moment(dates.from),
      max: moment(dates.to),
    });

    const intervalResult = buckets.getInterval();
    if (asExpression) {
      return intervalResult.expression;
    }
    return intervalResult;
  }

  return calculateAutoTimeExpression;
}

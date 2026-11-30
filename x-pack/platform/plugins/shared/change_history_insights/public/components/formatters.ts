/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { MetricFormat } from '../../common';

export type DeltaDirection = 'up' | 'down' | 'flat';

export interface MetricDelta {
  readonly percentChange: number;
  readonly direction: DeltaDirection;
}

const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const MS_PER_DAY = 24 * MS_PER_HOUR;

const EMPTY_VALUE = '—';

const formatNumber = (value: number, options: Intl.NumberFormatOptions = {}): string =>
  new Intl.NumberFormat(i18n.getLocale(), {
    maximumFractionDigits: 2,
    ...options,
  }).format(value);

export const formatDuration = (durationMs: number): string => {
  if (durationMs < MS_PER_MINUTE) {
    return i18n.translate('xpack.changeHistoryInsights.duration.lessThanMinute', {
      defaultMessage: '< 1m',
    });
  }
  if (durationMs < MS_PER_HOUR) {
    return i18n.translate('xpack.changeHistoryInsights.duration.minutes', {
      defaultMessage: '{minutes}m',
      values: { minutes: Math.floor(durationMs / MS_PER_MINUTE) },
    });
  }
  if (durationMs < MS_PER_DAY) {
    const hours = Math.floor(durationMs / MS_PER_HOUR);
    const minutes = Math.floor((durationMs % MS_PER_HOUR) / MS_PER_MINUTE);
    return minutes === 0
      ? i18n.translate('xpack.changeHistoryInsights.duration.hours', {
          defaultMessage: '{hours}h',
          values: { hours },
        })
      : i18n.translate('xpack.changeHistoryInsights.duration.hoursMinutes', {
          defaultMessage: '{hours}h {minutes}m',
          values: { hours, minutes },
        });
  }
  const days = Math.floor(durationMs / MS_PER_DAY);
  const hours = Math.floor((durationMs % MS_PER_DAY) / MS_PER_HOUR);
  return hours === 0
    ? i18n.translate('xpack.changeHistoryInsights.duration.days', {
        defaultMessage: '{days}d',
        values: { days },
      })
    : i18n.translate('xpack.changeHistoryInsights.duration.daysHours', {
        defaultMessage: '{days}d {hours}h',
        values: { days, hours },
      });
};

const formatMetricDuration = (durationMs: number): string => {
  if (durationMs < MS_PER_SECOND) {
    return i18n.translate('xpack.changeHistoryInsights.metricDuration.milliseconds', {
      defaultMessage: '{milliseconds}ms',
      values: {
        milliseconds: formatNumber(durationMs, { maximumFractionDigits: 0 }),
      },
    });
  }
  if (durationMs < MS_PER_MINUTE) {
    return i18n.translate('xpack.changeHistoryInsights.metricDuration.seconds', {
      defaultMessage: '{seconds}s',
      values: {
        seconds: formatNumber(durationMs / MS_PER_SECOND, {
          maximumFractionDigits: 1,
        }),
      },
    });
  }
  return formatDuration(durationMs);
};

export const formatMetricValue = (
  value: number | null,
  format: MetricFormat = 'number'
): string => {
  if (value === null) {
    return EMPTY_VALUE;
  }
  switch (format) {
    case 'number':
      return formatNumber(value);
    case 'percent':
      return formatNumber(value, {
        style: 'percent',
        maximumFractionDigits: 1,
      });
    case 'duration_ms':
      return formatMetricDuration(value);
    default: {
      const unhandled: never = format;
      return unhandled;
    }
  }
};

export const formatPerDayRate = (perDay: number | null): string | null =>
  perDay === null
    ? null
    : i18n.translate('xpack.changeHistoryInsights.perDayRate', {
        defaultMessage: '{rate}/day',
        values: { rate: formatNumber(perDay, { maximumFractionDigits: 1 }) },
      });

/** A relative change from zero is undefined, so report any move away from zero as ±100%. */
const computeDeltaFromZero = (current: number): number => Math.sign(current) * 100;

export const computeMetricDelta = (
  current: number | null,
  previous: number | null
): MetricDelta | null => {
  if (current === null || previous === null || (current === 0 && previous === 0)) {
    return null;
  }
  const percentChange =
    previous === 0
      ? computeDeltaFromZero(current)
      : ((current - previous) / Math.abs(previous)) * 100;
  const direction: DeltaDirection = percentChange > 0 ? 'up' : percentChange < 0 ? 'down' : 'flat';
  return { percentChange, direction };
};

export const formatPercentChange = (percentChange: number): string =>
  formatNumber(percentChange / 100, {
    style: 'percent',
    maximumFractionDigits: 1,
    signDisplay: 'exceptZero',
  });

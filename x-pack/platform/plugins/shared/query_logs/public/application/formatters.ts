/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const NOT_AVAILABLE = i18n.translate('xpack.queryLogs.notAvailable', {
  defaultMessage: 'Not available',
});
export const TIME_LABEL = i18n.translate('xpack.queryLogs.time', { defaultMessage: 'Time' });
export const DURATION_LABEL = i18n.translate('xpack.queryLogs.duration', {
  defaultMessage: 'Duration',
});
export const INDICES_LABEL = i18n.translate('xpack.queryLogs.indices', {
  defaultMessage: 'Requested indices',
});
export const CLUSTER_LABEL = i18n.translate('xpack.queryLogs.cluster', {
  defaultMessage: 'Cluster',
});
export const USER_LABEL = i18n.translate('xpack.queryLogs.user', {
  defaultMessage: 'User or API key',
});
export const YES_LABEL = i18n.translate('xpack.queryLogs.yes', { defaultMessage: 'Yes' });
export const NO_LABEL = i18n.translate('xpack.queryLogs.no', { defaultMessage: 'No' });

export const formatQueryType = (type?: string): string => {
  if (type === 'esql') return 'ES|QL';
  if (type === 'promql') return 'PromQL';
  return type?.toUpperCase() || NOT_AVAILABLE;
};

/** Converts Kibana's resolved time zone for Intl, which uses undefined for the browser's zone. */
export const getIntlTimeZone = (timeZone: string): string | undefined =>
  timeZone === 'local' ? undefined : timeZone;

/** Formats milliseconds for the current locale. */
export const formatDuration = (value?: number | null): string =>
  value == null
    ? NOT_AVAILABLE
    : new Intl.NumberFormat(i18n.getLocale(), { style: 'unit', unit: 'millisecond' }).format(value);

/** Formats an optional timestamp in Kibana's configured time zone. */
export const formatTimestamp = (value: number | undefined, timeZone: string): string =>
  value == null
    ? NOT_AVAILABLE
    : new Intl.DateTimeFormat(i18n.getLocale(), {
        timeZone: getIntlTimeZone(timeZone),
        dateStyle: 'short',
        timeStyle: 'medium',
      }).format(value);

/** Formats Elasticsearch nanosecond measurements in milliseconds. */
export const formatNanoseconds = (value: number): string => {
  const milliseconds = value / 1_000_000;
  return value > 0 && milliseconds < 0.0005
    ? i18n.translate('xpack.queryLogs.duration.underOneMicrosecond', {
        defaultMessage: '< 0.001 ms',
      })
    : formatDuration(milliseconds);
};

const BYTE_UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const;

/** Formats a byte count in the largest readable binary unit. */
export const formatBytes = (value: number): string => {
  const unit = BYTE_UNITS.findIndex((_, index) => value < 1024 ** (index + 1));
  const index = unit === -1 ? BYTE_UNITS.length - 1 : unit;
  return new Intl.NumberFormat(i18n.getLocale(), {
    style: 'unit',
    unit: BYTE_UNITS[index],
    maximumFractionDigits: index === 0 ? 0 : 1,
  }).format(value / 1024 ** index);
};

/** Pretty-prints JSON, or returns the original text if it is invalid or a number would lose precision. */
export const formatJson = (value: string): string => {
  let losesPrecision = false;
  try {
    const parsed = JSON.parse(value, (_key, item) => {
      if (typeof item === 'number' && Math.abs(item) > Number.MAX_SAFE_INTEGER) {
        losesPrecision = true;
      }
      return item;
    });
    return losesPrecision ? value : JSON.stringify(parsed, null, 2);
  } catch {
    return value;
  }
};

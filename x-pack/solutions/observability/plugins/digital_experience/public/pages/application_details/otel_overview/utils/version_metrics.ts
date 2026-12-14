/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type {
  VersionComparedMetric,
  VersionMetricComparison,
} from '../../../../../common/versions';
import { useFormatters } from '../../../../hooks/use_formatters';
import { formatDurationMs } from '../../../../utils/format_duration';

export const VERSION_METRIC_LABELS: Record<VersionComparedMetric, string> = {
  lcp: i18n.translate('xpack.digitalExperience.overview.versions.metric.lcp', {
    defaultMessage: 'LCP (p75)',
  }),
  inp: i18n.translate('xpack.digitalExperience.overview.versions.metric.inp', {
    defaultMessage: 'INP (p75)',
  }),
  cls: i18n.translate('xpack.digitalExperience.overview.versions.metric.cls', {
    defaultMessage: 'CLS (p75)',
  }),
  jsErrorsPerLoad: i18n.translate('xpack.digitalExperience.overview.versions.metric.jsErrors', {
    defaultMessage: 'JS errors per page load',
  }),
  failedHttpRatio: i18n.translate(
    'xpack.digitalExperience.overview.versions.metric.failedRequests',
    { defaultMessage: 'Failed HTTP requests' }
  ),
};

const CLS_DECIMALS = 3;

/** Formats the compared metrics of a version, and the change between two values. */
export const useVersionMetricFormat = () => {
  const {
    formatDecimal,
    formatErrorRate,
    formatPrecisePercent,
    formatSignedNumber,
    formatSignedPercent,
  } = useFormatters();

  const formatMetric = (metric: VersionComparedMetric, value: number): string => {
    switch (metric) {
      case 'lcp':
      case 'inp':
        return formatDurationMs(value);
      case 'cls':
        return formatDecimal(value, CLS_DECIMALS);
      case 'jsErrorsPerLoad':
        return formatErrorRate(value);
      case 'failedHttpRatio':
        return formatPrecisePercent(value);
    }
  };

  /**
   * The change from the baseline: a share of it, or percentage points for a share, which reads
   * the same whatever the baseline is. `undefined` when either value is missing, or the baseline
   * is zero and a share of it has no meaning.
   */
  const formatChange = ({
    metric,
    value,
    baseline,
    delta,
  }: VersionMetricComparison): string | undefined => {
    if (delta === null || value === null || baseline === null) {
      return undefined;
    }
    if (metric === 'failedHttpRatio') {
      return i18n.translate('xpack.digitalExperience.overview.versions.change.percentagePoints', {
        defaultMessage: '{points} pp',
        values: { points: formatSignedNumber(delta * 100) },
      });
    }
    return baseline === 0 ? undefined : formatSignedPercent(delta / baseline);
  };

  return { formatMetric, formatChange };
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { toComparedValue } from '../../../../../common/mobile/kpis';
import {
  VERSION_METRIC_CHANGE_UNITS,
  type VersionComparedMetric,
  type VersionMetricComparison,
} from '../../../../../common/versions';
import { useFormatters } from '../../../../hooks/use_formatters';
import { JS_ERRORS_PER_PAGE_LOAD_LABEL } from '../../../../labels';
import { formatChange as formatComparedChange } from '../../../../utils/compared_value';
import { formatDurationMs } from '../../../../utils/format_duration';
import { VITAL_LABELS } from '../../../../utils/web_vitals';

const p75Label = (vital: 'lcp' | 'inp' | 'cls'): string =>
  i18n.translate('xpack.digitalExperience.overview.versions.metric.p75', {
    defaultMessage: '{vital} (p75)',
    values: { vital: VITAL_LABELS[vital] },
  });

export const VERSION_METRIC_LABELS: Record<VersionComparedMetric, string> = {
  lcp: p75Label('lcp'),
  inp: p75Label('inp'),
  cls: p75Label('cls'),
  jsErrorsPerLoad: JS_ERRORS_PER_PAGE_LOAD_LABEL,
  failedHttpRatio: i18n.translate(
    'xpack.digitalExperience.overview.versions.metric.failedRequests',
    { defaultMessage: 'Failed HTTP requests' }
  ),
};

/** The metrics that are core web vitals, which the Overview shows colored by their rating. */
export const VERSION_VITAL_METRICS = ['lcp', 'inp', 'cls'] as const;

export const isVitalMetric = (
  metric: VersionComparedMetric
): metric is (typeof VERSION_VITAL_METRICS)[number] =>
  VERSION_VITAL_METRICS.some((vital) => vital === metric);

/** Formats the compared metrics of a version, and the change between two values. */
export const useVersionMetricFormat = () => {
  const formatters = useFormatters();
  const { formatDecimal, formatErrorRate, formatPrecisePercent } = formatters;

  const formatMetric = (metric: VersionComparedMetric, value: number): string => {
    switch (metric) {
      case 'lcp':
      case 'inp':
        return formatDurationMs(value);
      case 'cls':
        return formatDecimal(value, 3);
      case 'jsErrorsPerLoad':
        return formatErrorRate(value);
      case 'failedHttpRatio':
        return formatPrecisePercent(value);
    }
  };

  /**
   * The change from the baseline as the KPI tiles and the scorecard show it: a share of it, or
   * percentage points for a share. `undefined` when either value is missing, or the baseline is
   * zero and a share of it has no meaning.
   */
  const formatChange = ({ metric, value, baseline }: VersionMetricComparison): string | undefined =>
    formatComparedChange(
      toComparedValue(value, baseline),
      VERSION_METRIC_CHANGE_UNITS[metric],
      formatters
    )?.label;

  return { formatMetric, formatChange };
};

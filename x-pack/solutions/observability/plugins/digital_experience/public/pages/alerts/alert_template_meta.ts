/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type {
  AlertTemplateId,
  AlertWebVital,
  MobileFreezeKind,
  ReleaseRegressionMetric,
  TrafficDropMetric,
} from '../../../common/types/alerts';

export const ALERT_TEMPLATE_LABELS: Readonly<Record<AlertTemplateId, string>> = {
  web_vital: i18n.translate('xpack.digitalExperience.alerts.template.webVital', {
    defaultMessage: 'Core Web Vital (p75)',
  }),
  js_error_rate: i18n.translate('xpack.digitalExperience.alerts.template.jsErrorRate', {
    defaultMessage: 'JS error rate',
  }),
  error_group_spike: i18n.translate('xpack.digitalExperience.alerts.template.errorGroupSpike', {
    defaultMessage: 'Error group spike',
  }),
  traffic_drop: i18n.translate('xpack.digitalExperience.alerts.template.trafficDrop', {
    defaultMessage: 'Traffic drop',
  }),
  release_regression: i18n.translate(
    'xpack.digitalExperience.alerts.template.releaseRegressionLabel',
    { defaultMessage: 'Release regression' }
  ),
  mobile_crash_free_sessions: i18n.translate(
    'xpack.digitalExperience.alerts.template.mobileCrashFreeSessions',
    { defaultMessage: 'Crash-free sessions' }
  ),
  mobile_freeze_rate: i18n.translate('xpack.digitalExperience.alerts.template.mobileFreezeRate', {
    defaultMessage: 'ANR / Hang rate',
  }),
};

export const isPercentageTemplate = (templateId: AlertTemplateId): boolean =>
  templateId === 'js_error_rate' ||
  templateId === 'release_regression' ||
  templateId === 'mobile_crash_free_sessions' ||
  templateId === 'mobile_freeze_rate';

export const thresholdToDisplayNumber = (templateId: AlertTemplateId, threshold: number): number =>
  isPercentageTemplate(templateId) ? Number((threshold * 100).toFixed(4)) : threshold;

export const displayNumberToThreshold = (templateId: AlertTemplateId, value: number): number =>
  isPercentageTemplate(templateId) ? Number((value / 100).toPrecision(15)) : value;

export const getThresholdUnitLabel = ({
  templateId,
  vital,
  metric,
}: {
  templateId: AlertTemplateId;
  vital?: AlertWebVital;
  metric?: TrafficDropMetric | ReleaseRegressionMetric;
}): string => {
  if (templateId === 'web_vital') {
    return vital === 'cls' ? 'score' : 'ms';
  }
  if (isPercentageTemplate(templateId)) {
    return '%';
  }
  if (templateId === 'error_group_spike') {
    return i18n.translate('xpack.digitalExperience.alerts.unit.occurrences', {
      defaultMessage: 'occurrences',
    });
  }
  return metric === 'page_loads'
    ? i18n.translate('xpack.digitalExperience.alerts.unit.pageLoads', {
        defaultMessage: 'page loads',
      })
    : i18n.translate('xpack.digitalExperience.alerts.unit.sessions', {
        defaultMessage: 'sessions',
      });
};

export const formatAlertValue = ({
  templateId,
  value,
  vital,
}: {
  templateId: AlertTemplateId | null;
  value: number | null;
  vital?: AlertWebVital;
}): string => {
  if (value === null || !Number.isFinite(value)) {
    return '—';
  }
  if (templateId === 'web_vital') {
    if (vital === 'cls' || (vital === undefined && value < 5)) {
      return value.toFixed(3);
    }
    return `${Math.round(value).toLocaleString()} ms`;
  }
  if (templateId !== null && isPercentageTemplate(templateId)) {
    const pct = value * 100;
    return `${pct >= 10 ? pct.toFixed(1) : pct.toFixed(2)}%`;
  }
  return Number.isInteger(value) ? value.toLocaleString() : value.toFixed(2);
};

export const getFreezeKindLabel = (kind: MobileFreezeKind): string =>
  kind === 'hang'
    ? i18n.translate('xpack.digitalExperience.alerts.freezeKind.hang', {
        defaultMessage: 'iOS Hang rate',
      })
    : i18n.translate('xpack.digitalExperience.alerts.freezeKind.anr', {
        defaultMessage: 'Android ANR rate',
      });

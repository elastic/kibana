/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type {
  AlertGroupByField,
  AlertTemplateId,
  AlertWebVital,
  MobileFreezeKind,
  TrafficDropMetric,
} from '../../../common/types/alerts';

export const WEB_ALERT_TEMPLATES: readonly AlertTemplateId[] = [
  'web_vital',
  'js_error_rate',
  'error_group_spike',
  'traffic_drop',
];

export const MOBILE_ALERT_TEMPLATES: readonly AlertTemplateId[] = [
  'mobile_crash_free_sessions',
  'mobile_freeze_rate',
];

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
  mobile_crash_free_sessions: i18n.translate(
    'xpack.digitalExperience.alerts.template.mobileCrashFreeSessions',
    { defaultMessage: 'Crash-free sessions' }
  ),
  mobile_freeze_rate: i18n.translate('xpack.digitalExperience.alerts.template.mobileFreezeRate', {
    defaultMessage: 'ANR / Hang rate',
  }),
};

export const ALERT_GROUP_BY_LABELS: Readonly<Record<AlertGroupByField, string>> = {
  page: i18n.translate('xpack.digitalExperience.alerts.groupBy.page', {
    defaultMessage: 'Page / Screen',
  }),
  version: i18n.translate('xpack.digitalExperience.alerts.groupBy.version', {
    defaultMessage: 'App version',
  }),
  environment: i18n.translate('xpack.digitalExperience.alerts.groupBy.environment', {
    defaultMessage: 'Environment',
  }),
};

export const ALERT_EVERY_OPTIONS = [
  { value: '1m', text: '1m' },
  { value: '5m', text: '5m' },
  { value: '10m', text: '10m' },
  { value: '15m', text: '15m' },
  { value: '30m', text: '30m' },
  { value: '1h', text: '1h' },
] as const;

export const ALERT_LOOKBACK_OPTIONS = [
  { value: '5m', text: '5m' },
  { value: '15m', text: '15m' },
  { value: '30m', text: '30m' },
  { value: '1h', text: '1h' },
  { value: '6h', text: '6h' },
  { value: '24h', text: '24h' },
] as const;

export const isPercentageTemplate = (templateId: AlertTemplateId): boolean =>
  templateId === 'js_error_rate' ||
  templateId === 'mobile_crash_free_sessions' ||
  templateId === 'mobile_freeze_rate';

export const thresholdToDisplayNumber = (templateId: AlertTemplateId, threshold: number): number =>
  isPercentageTemplate(templateId) ? Number((threshold * 100).toFixed(4)) : threshold;

export const displayNumberToThreshold = (templateId: AlertTemplateId, value: number): number =>
  isPercentageTemplate(templateId) ? value / 100 : value;

export const getThresholdUnitLabel = ({
  templateId,
  vital,
  metric,
}: {
  templateId: AlertTemplateId;
  vital?: AlertWebVital;
  metric?: TrafficDropMetric;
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

export const getAlertingRuleHref = (prependBasePath: (path: string) => string, ruleId: string) =>
  prependBasePath(`/app/alerting/rules/${encodeURIComponent(ruleId)}`);

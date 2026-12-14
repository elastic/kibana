/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEnvironmentLabel } from '@kbn/apm-types';
import { i18n } from '@kbn/i18n';
import {
  ALERT_LOOKBACKS,
  type AlertGroupByField,
  type AlertTemplateId,
  type AlertWebVital,
  type MobileFreezeKind,
  type ReleaseRegressionMetric,
  type TrafficDropMetric,
} from '../../../common/types/alerts';

export const ALERT_EVERY_OPTIONS = [
  { value: '1m', text: '1m' },
  { value: '5m', text: '5m' },
  { value: '10m', text: '10m' },
  { value: '15m', text: '15m' },
  { value: '30m', text: '30m' },
  { value: '1h', text: '1h' },
] as const;

export const ALERT_LOOKBACK_OPTIONS = ALERT_LOOKBACKS.map((value) => ({ value, text: value }));

export const WEB_ALERT_TEMPLATES: readonly AlertTemplateId[] = [
  'web_vital',
  'js_error_rate',
  'error_group_spike',
  'traffic_drop',
  'release_regression',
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
  release_regression: i18n.translate(
    'xpack.digitalExperience.alerts.template.releaseRegressionLabel',
    {
      defaultMessage: 'Release regression',
    }
  ),
  mobile_crash_free_sessions: i18n.translate(
    'xpack.digitalExperience.alerts.template.mobileCrashFreeSessions',
    { defaultMessage: 'Crash-free sessions' }
  ),
  mobile_freeze_rate: i18n.translate('xpack.digitalExperience.alerts.template.mobileFreezeRate', {
    defaultMessage: 'ANR / Hang rate',
  }),
};

export const ALERT_TEMPLATE_DESCRIPTIONS: Readonly<Record<AlertTemplateId, string>> = {
  web_vital: i18n.translate('xpack.digitalExperience.alerts.templateDescription.webVital', {
    defaultMessage: 'Alert when the p75 of a Core Web Vital exceeds a threshold.',
  }),
  js_error_rate: i18n.translate('xpack.digitalExperience.alerts.templateDescription.jsErrorRate', {
    defaultMessage: 'Alert when JavaScript exceptions per page view exceed a rate.',
  }),
  error_group_spike: i18n.translate(
    'xpack.digitalExperience.alerts.templateDescription.errorGroupSpike',
    { defaultMessage: 'Alert when an error group occurs more often than a threshold.' }
  ),
  traffic_drop: i18n.translate('xpack.digitalExperience.alerts.templateDescription.trafficDrop', {
    defaultMessage:
      'Alert when sessions or page loads in the recent half of the lookback window fall below a floor.',
  }),
  release_regression: i18n.translate(
    'xpack.digitalExperience.alerts.template.releaseRegressionDescription',
    {
      defaultMessage:
        'Alert when a Core Web Vital or JS errors per page load increase after a release.',
    }
  ),
  mobile_crash_free_sessions: i18n.translate(
    'xpack.digitalExperience.alerts.templateDescription.mobileCrashFreeSessions',
    {
      defaultMessage:
        'Alert when the share of sessions without a native crash falls below a target.',
    }
  ),
  mobile_freeze_rate: i18n.translate(
    'xpack.digitalExperience.alerts.templateDescription.mobileFreezeRate',
    { defaultMessage: 'Alert when the share of users hitting an ANR or hang exceeds a rate.' }
  ),
};

export const getGroupByLabel = (field: AlertGroupByField, isMobile: boolean): string => {
  switch (field) {
    case 'page':
      return isMobile
        ? i18n.translate('xpack.digitalExperience.alerts.groupBy.screen', {
            defaultMessage: 'Screen',
          })
        : i18n.translate('xpack.digitalExperience.alerts.groupBy.page', {
            defaultMessage: 'Page',
          });
    case 'version':
      return i18n.translate('xpack.digitalExperience.alerts.groupBy.version', {
        defaultMessage: 'App version',
      });
    case 'environment':
      return i18n.translate('xpack.digitalExperience.alerts.groupBy.environment', {
        defaultMessage: 'Environment',
      });
  }
};

/** Label and tooltip for templates with a configurable sample floor. */
export const getMinSamplesCopy = (
  templateId: AlertTemplateId,
  metric?: TrafficDropMetric
): { label: string; help: string } | null => {
  switch (templateId) {
    case 'web_vital':
      return {
        label: i18n.translate('xpack.digitalExperience.alerts.minSamples.webVitalLabel', {
          defaultMessage: 'Min samples',
        }),
        help: i18n.translate('xpack.digitalExperience.alerts.minSamples.webVitalHelp', {
          defaultMessage:
            'Groups with fewer vital samples in the lookback window are not evaluated.',
        }),
      };
    case 'js_error_rate':
      return {
        label: i18n.translate('xpack.digitalExperience.alerts.minSamples.jsErrorRateLabel', {
          defaultMessage: 'Min page views',
        }),
        help: i18n.translate('xpack.digitalExperience.alerts.minSamples.jsErrorRateHelp', {
          defaultMessage: 'Groups with fewer page views in the lookback window are not evaluated.',
        }),
      };
    case 'error_group_spike':
    case 'release_regression':
      return null;
    case 'traffic_drop':
      return {
        label: i18n.translate('xpack.digitalExperience.alerts.minSamples.trafficDropLabel', {
          defaultMessage: 'Min baseline',
        }),
        help:
          metric === 'page_loads'
            ? i18n.translate('xpack.digitalExperience.alerts.minSamples.trafficDropPageLoadsHelp', {
                defaultMessage:
                  'Only groups with at least this many page loads in the earlier half of the lookback window can alert.',
              })
            : i18n.translate('xpack.digitalExperience.alerts.minSamples.trafficDropSessionsHelp', {
                defaultMessage:
                  'Only groups with at least this many sessions in the earlier half of the lookback window can alert.',
              }),
      };
    case 'mobile_crash_free_sessions':
      return {
        label: i18n.translate('xpack.digitalExperience.alerts.minSamples.crashFreeLabel', {
          defaultMessage: 'Min sessions',
        }),
        help: i18n.translate('xpack.digitalExperience.alerts.minSamples.crashFreeHelp', {
          defaultMessage: 'Groups with fewer sessions in the lookback window are not evaluated.',
        }),
      };
    case 'mobile_freeze_rate':
      return {
        label: i18n.translate('xpack.digitalExperience.alerts.minSamples.freezeRateLabel', {
          defaultMessage: 'Min users',
        }),
        help: i18n.translate('xpack.digitalExperience.alerts.minSamples.freezeRateHelp', {
          defaultMessage: 'Groups with fewer users in the lookback window are not evaluated.',
        }),
      };
  }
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

export const formatReleaseGroup = (group: Record<string, string>): string =>
  i18n.translate('xpack.digitalExperience.alerts.preview.releasePairLabel', {
    defaultMessage: '{environment}: {previous} → {current}',
    values: {
      environment: getEnvironmentLabel(group.environment),
      previous: group.previous_version,
      current: group.current_version,
    },
  });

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

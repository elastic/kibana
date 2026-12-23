/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

const t = (key: string, defaultMessage: string) =>
  i18n.translate(`xpack.securitySolution.flyoutV2.detonation.sandboxAlerts.${key}`, {
    defaultMessage,
  });

export const SANDBOX_ALERTS = t('title', 'Detonation Alerts');
export const SANDBOX_ALERT = t('alertTitle', 'Detonation Alert');
export const SANDBOX_ALERTS_COUNT_LABEL = t('countLabel', 'Detonation alerts');
export const DISCLAIMER_TITLE = t(
  'disclaimerTitle',
  'Detonation alerts were raised on the lab VM, not in your environment.'
);
export const DISCLAIMER_TEXT = t(
  'disclaimerText',
  'Detonation alerts are raised on the lab VM while the file runs. They are not created in Alerts, are not counted in your alert totals and have no effect on your environment.'
);
export const DISCLAIMER_SHORT = t(
  'disclaimerShort',
  'Detonation alerts were raised on the lab VM, not in your environment.'
);
export const RULE = t('rule', 'Rule');
export const SEVERITY = t('severity', 'Severity');
export const STATUS = t('status', 'Status');
export const OPEN_ALERT = t('openAlert', 'Open detonation alert');
export const DESCRIPTION = t('description', 'What happened');
export const PROCESS = t('process', 'Process');
export const TECHNIQUE = t('technique', 'Technique');
export const DETECTED = t('detected', 'Detected');
export const ENVIRONMENT = t('environment', 'Environment');
export const SANDBOX_ENVIRONMENT = t('sandboxEnvironment', 'Lab VM (Windows 11 x64)');
export const OPEN_LIST = t('openList', 'Open all detonation alerts');
export const ALERT_BADGE = t('alertBadge', 'Alert');
export const RISK_SCORE = t('riskScore', 'Risk score');
export const ABOUT = t('about', 'About');
export const RULE_DESCRIPTION = t('ruleDescription', 'What happened');
export const HIGHLIGHTED_FIELDS = t('highlightedFields', 'Highlighted fields');
export const FIELD = t('field', 'Field');
export const VALUE = t('value', 'Value');
export const TAKE_ACTION = t('takeAction', 'Take action');
export const ACTIONS_TBD = t('actionsTbd', 'Actions TBD');

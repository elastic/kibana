/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { BUDGET_PER_HOUR_MAX, LOOKBACK_HOURS_MAX, LOOKBACK_HOURS_MIN } from '@kbn/alertzero-common';

export const MINIMUM_CONFIDENCE_SCORE_LABEL = i18n.translate(
  'xpack.alertzero.watches.settings.alertTriage.minimumConfidenceScoreLabel',
  { defaultMessage: 'Minimum confidence score' }
);

export const MINIMUM_CONFIDENCE_SCORE_HELP_TEXT = i18n.translate(
  'xpack.alertzero.watches.settings.alertTriage.minimumConfidenceScoreHelpText',
  {
    defaultMessage:
      'Set the lowest false positive confidence score at which an alert is proposed for closure or auto-closed.',
  }
);

export const MINIMUM_CONFIDENCE_SCORE_DETAIL_TEXT = i18n.translate(
  'xpack.alertzero.watches.settings.alertTriage.minimumConfidenceScoreDetailText',
  {
    defaultMessage:
      "Alerts below this score are still tagged with their classification, but aren't proposed for closure or closed. Lower scores let more alerts qualify; higher scores let fewer qualify.",
  }
);

export const BUDGET_PER_HOUR_LABEL = i18n.translate(
  'xpack.alertzero.watches.settings.alertTriage.budgetPerHourLabel',
  { defaultMessage: 'Triage budget per hour' }
);

export const BUDGET_PER_HOUR_HELP_TEXT = i18n.translate(
  'xpack.alertzero.watches.settings.alertTriage.budgetPerHourHelpText',
  { defaultMessage: 'How much triage work the worker plans each hour, in cost units.' }
);

export const getBudgetPerHourDetailText = (min: number): string =>
  i18n.translate('xpack.alertzero.watches.settings.alertTriage.budgetPerHourDetailText', {
    defaultMessage:
      'A batch of alerts costs a fixed overhead plus a cost per alert, so a larger budget triages more alerts and uses more model capacity. The budget is split across runs: a shorter schedule means smaller, more frequent runs, and only raising the budget triages more alerts per hour. Between {min} and {max}; the minimum rises with a shorter schedule so each run can fund at least one batch.',
    values: { min, max: BUDGET_PER_HOUR_MAX },
  });

export const BUDGET_PER_HOUR_ARIA_LABEL = i18n.translate(
  'xpack.alertzero.watches.settings.alertTriage.budgetPerHourAriaLabel',
  { defaultMessage: 'Triage budget per hour' }
);

export const MINIMUM_SEVERITY_LABEL = i18n.translate(
  'xpack.alertzero.watches.settings.alertTriage.minimumSeverityLabel',
  { defaultMessage: 'Minimum severity' }
);

export const MINIMUM_SEVERITY_HELP_TEXT = i18n.translate(
  'xpack.alertzero.watches.settings.alertTriage.minimumSeverityHelpText',
  { defaultMessage: 'Select the lowest alert severity to triage.' }
);

export const MINIMUM_SEVERITY_DETAIL_TEXT = i18n.translate(
  'xpack.alertzero.watches.settings.alertTriage.minimumSeverityDetailText',
  {
    defaultMessage: 'Alerts below this severity are skipped. To triage every alert, select Low.',
  }
);

export const EXCLUDE_BUILDING_BLOCKS_LABEL = i18n.translate(
  'xpack.alertzero.watches.settings.alertTriage.excludeBuildingBlocksLabel',
  { defaultMessage: 'Exclude building block alerts' }
);

export const EXCLUDE_BUILDING_BLOCKS_DETAIL_TEXT = i18n.translate(
  'xpack.alertzero.watches.settings.alertTriage.excludeBuildingBlocksDetailText',
  {
    defaultMessage:
      'Alerts marked as Building Block detections by the rule configuration will be skipped.',
  }
);

export const EXCLUDED_RULE_TAGS_LABEL = i18n.translate(
  'xpack.alertzero.watches.settings.alertTriage.excludedRuleTagsLabel',
  { defaultMessage: 'Excluded rule tags' }
);

export const EXCLUDED_RULE_TAGS_HELP_TEXT = i18n.translate(
  'xpack.alertzero.watches.settings.alertTriage.excludedRuleTagsHelpText',
  { defaultMessage: 'Skip alerts from rules that carry any of these tags.' }
);

export const EXCLUDED_RULE_TAGS_DETAIL_TEXT = i18n.translate(
  'xpack.alertzero.watches.settings.alertTriage.excludedRuleTagsDetailText',
  {
    defaultMessage: 'Press Enter after each tag to add multiple. Tags are case-sensitive.',
  }
);

export const EXCLUDED_RULE_TAGS_PLACEHOLDER = i18n.translate(
  'xpack.alertzero.watches.settings.alertTriage.excludedRuleTagsPlaceholder',
  { defaultMessage: 'Add a rule tag, for example in-development' }
);

export const excludedRuleTagTooLong = (max: number) =>
  i18n.translate('xpack.alertzero.watches.settings.alertTriage.excludedRuleTagTooLong', {
    defaultMessage: 'A tag can be at most {max} characters.',
    values: { max },
  });

export const excludedRuleTagsLimitReached = (max: number) =>
  i18n.translate('xpack.alertzero.watches.settings.alertTriage.excludedRuleTagsLimitReached', {
    defaultMessage: 'You can exclude at most {max} tags.',
    values: { max },
  });

export const SEVERITY_LOW = i18n.translate('xpack.alertzero.watches.settings.severity.low', {
  defaultMessage: 'Low',
});

export const SEVERITY_MEDIUM = i18n.translate('xpack.alertzero.watches.settings.severity.medium', {
  defaultMessage: 'Medium',
});

export const SEVERITY_HIGH = i18n.translate('xpack.alertzero.watches.settings.severity.high', {
  defaultMessage: 'High',
});

export const SEVERITY_CRITICAL = i18n.translate(
  'xpack.alertzero.watches.settings.severity.critical',
  { defaultMessage: 'Critical' }
);

export const LOOKBACK_HOURS_LABEL = i18n.translate(
  'xpack.alertzero.watches.settings.alertTriage.lookbackHoursLabel',
  { defaultMessage: 'Lookback (hours)' }
);

export const LOOKBACK_HOURS_HELP_TEXT = i18n.translate(
  'xpack.alertzero.watches.settings.alertTriage.lookbackHoursHelpText',
  { defaultMessage: 'How many hours back each run looks for alerts to triage.' }
);

export const LOOKBACK_HOURS_DETAIL_TEXT = i18n.translate(
  'xpack.alertzero.watches.settings.alertTriage.lookbackHoursDetailText',
  {
    defaultMessage: 'Alerts older than this are not triaged. Between {min} and {max}.',
    values: { min: LOOKBACK_HOURS_MIN, max: LOOKBACK_HOURS_MAX },
  }
);

export const LOOKBACK_HOURS_ARIA_LABEL = i18n.translate(
  'xpack.alertzero.watches.settings.alertTriage.lookbackHoursAriaLabel',
  { defaultMessage: 'Lookback in hours' }
);

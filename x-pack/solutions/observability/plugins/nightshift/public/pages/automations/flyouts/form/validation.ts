/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import {
  MAX_AUTOMATION_INSTRUCTIONS_LENGTH,
  parsePresetSchedule,
  supportsMessageFilter,
} from '@kbn/nightshift-investigations-plugin/common';
import { getMessageFilterPatternIssue } from '@kbn/nightshift-investigations-plugin/common/message_filter_pattern';
import { MAX_DAILY_LIMIT, UNLIMITED_DAILY_LIMIT } from '../../utils/daily_usage';
import type { CatalogRule } from '../../../../data/rules/use_rule_catalog';
import {
  allowsClassicAlerts,
  getSupportedAlertSeverities,
  hasClassicOnlyFilters,
} from './alert_severity';
import { alertSeverityOptions } from './triggers/translations';
import {
  isSlackTrigger,
  toPresetSchedule,
  type AutomationFormValues,
  type TriggerFormValues,
} from './automation_form_values';

export const getAlertSeverityError = (
  trigger: Extract<TriggerFormValues, { kind: 'alert' }>,
  catalog?: CatalogRule[]
): string | undefined => {
  const supported = getSupportedAlertSeverities(trigger, catalog);
  const unsupported = trigger.severities.filter((severity) => !supported.includes(severity));
  if (unsupported.length === 0) return undefined;
  return i18n.translate('xpack.nightshift.automations.alertSeverity.unsupportedErrorMessage', {
    defaultMessage:
      '{severities} cannot match the selected alert rules and sources. Remove these severities or change the rule or source selection.',
    values: {
      severities: i18n.formatList(
        'conjunction',
        unsupported.map((severity) => alertSeverityOptions[severity])
      ),
    },
  });
};

/** Rule type, action group and message filters only match classic (Kibana rule) alerts. */
export const getClassicOnlyFiltersError = (
  trigger: Extract<TriggerFormValues, { kind: 'alert' }>
): string | undefined =>
  hasClassicOnlyFilters(trigger) && !allowsClassicAlerts(trigger)
    ? i18n.translate('xpack.nightshift.automations.alertFilters.classicOnlyErrorMessage', {
        defaultMessage:
          'Rule type, action group and message filters only apply to Kibana rule alerts. Include Kibana rule alerts in the alert sources, or remove these filters.',
      })
    : undefined;

/**
 * The error of a regex message filter RE2 cannot compile, or that compiles too large, with the
 * rules the API applies. Shared by the Slack and alert triggers.
 */
export const getMessageFilterError = ({
  messageFilter,
  messageFilterRegex,
}: {
  messageFilter: string;
  messageFilterRegex: boolean;
}): string | undefined => {
  const pattern = messageFilter.trim();
  if (!messageFilterRegex || !pattern) return undefined;
  const issue = getMessageFilterPatternIssue(pattern);
  if (issue === 'invalid') {
    return i18n.translate('xpack.nightshift.automations.messageFilter.invalidRegexErrorMessage', {
      defaultMessage:
        'Not a valid regular expression. Lookarounds and backreferences are not supported.',
    });
  }
  if (issue === 'too_large') {
    return i18n.translate('xpack.nightshift.automations.messageFilter.regexTooLargeErrorMessage', {
      defaultMessage: 'Regular expression is too large. Shorten it or use smaller repeat counts.',
    });
  }
  return undefined;
};

/** A reason filter needs rule types whose alerts the automations account can read. */
export const getUnsupportedReasonFilterError = (
  trigger: Extract<TriggerFormValues, { kind: 'alert' }>
): string | undefined =>
  trigger.messageFilter.trim() && !supportsMessageFilter(trigger.ruleTypeIds)
    ? i18n.translate('xpack.nightshift.automations.alertFilters.unsupportedReasonErrorMessage', {
        defaultMessage:
          'The reason filter does not support the selected rule types. Select only supported rule types, or remove the reason filter.',
      })
    : undefined;

export const validationLabels = {
  instructionsRequired: i18n.translate(
    'xpack.nightshift.automations.flyout.instructionsRequiredErrorMessage',
    {
      defaultMessage:
        'Add instructions describing what this scheduled automation should investigate.',
    }
  ),
  instructionsTooLong: i18n.translate(
    'xpack.nightshift.automations.flyout.instructionsTooLongErrorMessage',
    {
      defaultMessage: 'Instructions must be at most {limit} characters.',
      values: { limit: MAX_AUTOMATION_INSTRUCTIONS_LENGTH },
    }
  ),
  triggerRequired: i18n.translate('xpack.nightshift.automations.flyout.triggerRequired', {
    defaultMessage: 'Select a trigger to save',
  }),
  slackChannelsRequired: i18n.translate(
    'xpack.nightshift.automations.flyout.slackChannelsRequired',
    { defaultMessage: 'Select at least one channel.' }
  ),
  channelRequired: i18n.translate('xpack.nightshift.automations.flyout.channelRequired', {
    defaultMessage: 'Choose a Slack channel to post to before saving',
  }),
  personRequired: i18n.translate('xpack.nightshift.automations.flyout.personRequired', {
    defaultMessage: 'Choose who to message in Slack before saving',
  }),
};

export const isValidDailyLimit = (value: string): boolean => {
  if (value === UNLIMITED_DAILY_LIMIT) return true;
  const limit = Number(value);
  return value.trim() !== '' && Number.isInteger(limit) && limit >= 1 && limit <= MAX_DAILY_LIMIT;
};

export const isTriggerValid = (trigger?: TriggerFormValues): trigger is TriggerFormValues => {
  if (!trigger) return false;
  if (trigger.kind === 'every') {
    return parsePresetSchedule(toPresetSchedule(trigger)).success;
  }
  return true;
};

export const getInstructionsError = (
  instructions: string,
  trigger: TriggerFormValues
): string | undefined => {
  if (instructions.length > MAX_AUTOMATION_INSTRUCTIONS_LENGTH) {
    return validationLabels.instructionsTooLong;
  }
  if (trigger.kind === 'every' && !instructions.trim()) {
    return validationLabels.instructionsRequired;
  }
  return undefined;
};

export const getSaveBlocker = (
  values: AutomationFormValues,
  catalog?: CatalogRule[]
): string | undefined => {
  if (!values.trigger) return validationLabels.triggerRequired;
  if ('messageFilter' in values.trigger) {
    const messageFilterError = getMessageFilterError(values.trigger);
    if (messageFilterError) return messageFilterError;
  }
  if (values.trigger.kind === 'alert') {
    const severityError = getAlertSeverityError(values.trigger, catalog);
    if (severityError) return severityError;
    const classicOnlyError = getClassicOnlyFiltersError(values.trigger);
    if (classicOnlyError) return classicOnlyError;
    const reasonError = getUnsupportedReasonFilterError(values.trigger);
    if (reasonError) return reasonError;
  }
  if (values.instructions.length > MAX_AUTOMATION_INSTRUCTIONS_LENGTH) {
    return validationLabels.instructionsTooLong;
  }
  if (values.trigger && isSlackTrigger(values.trigger) && !values.trigger.channels.length) {
    return validationLabels.slackChannelsRequired;
  }
  if (
    values.slackAction &&
    values.slackAction.target !== 'thread' &&
    !values.slackAction.destination.trim()
  ) {
    return values.slackAction.target === 'channel'
      ? validationLabels.channelRequired
      : validationLabels.personRequired;
  }
  return undefined;
};

export const canSaveAutomation = (values: AutomationFormValues, catalog?: CatalogRule[]): boolean =>
  isTriggerValid(values.trigger) &&
  isValidDailyLimit(values.dailyDispatchLimit) &&
  !getSaveBlocker(values, catalog);

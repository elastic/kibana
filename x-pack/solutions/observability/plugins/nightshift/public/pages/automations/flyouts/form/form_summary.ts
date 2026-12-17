/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { isSlackTrigger, type AutomationFormValues } from './automation_form_values';

const summaryLabels = {
  hourly: i18n.translate('xpack.nightshift.automations.flyout.summaryHourly', {
    defaultMessage: 'every hour',
  }),
  daily: (time: string) =>
    i18n.translate('xpack.nightshift.automations.flyout.summaryDaily', {
      defaultMessage: 'every day at {time}',
      values: { time },
    }),
  weekly: (time: string) =>
    i18n.translate('xpack.nightshift.automations.flyout.summaryWeekly', {
      defaultMessage: 'every week at {time}',
      values: { time },
    }),
  alert: i18n.translate('xpack.nightshift.automations.flyout.summaryAlert', {
    defaultMessage: 'when an alert fires',
  }),
  slack: i18n.translate('xpack.nightshift.automations.flyout.summarySlack', {
    defaultMessage: 'when a Slack message arrives',
  }),
  slackIn: (channels: string) =>
    i18n.translate('xpack.nightshift.automations.flyout.summarySlackIn', {
      defaultMessage: 'when a Slack message arrives in {channels}',
      values: { channels },
    }),
  runs: (trigger: string) =>
    i18n.translate('xpack.nightshift.automations.flyout.summaryRuns', {
      defaultMessage: 'Runs {trigger}',
      values: { trigger },
    }),
  runsAndPosts: (trigger: string, destination: string) =>
    i18n.translate('xpack.nightshift.automations.flyout.summaryRunsAndPosts', {
      defaultMessage: 'Runs {trigger}, posts to {destination}',
      values: { trigger, destination },
    }),
  thread: i18n.translate('xpack.nightshift.automations.flyout.summaryThread', {
    defaultMessage: 'the message thread',
  }),
  directMessage: i18n.translate('xpack.nightshift.automations.flyout.summaryDirectMessage', {
    defaultMessage: 'a direct message',
  }),
};

export const getFormSummary = (
  { trigger, slackAction }: Pick<AutomationFormValues, 'trigger' | 'slackAction'>,
  formatChannel: (value: string) => string
): string | undefined => {
  if (!trigger) return undefined;

  let triggerSummary: string;
  if (trigger.kind === 'every') {
    if (trigger.unit === 'hour') triggerSummary = summaryLabels.hourly;
    else if (trigger.unit === 'week') triggerSummary = summaryLabels.weekly(trigger.time);
    else triggerSummary = summaryLabels.daily(trigger.time);
  } else if (isSlackTrigger(trigger)) {
    triggerSummary = trigger.channels.length
      ? summaryLabels.slackIn(trigger.channels.map(formatChannel).join(', '))
      : summaryLabels.slack;
  } else {
    triggerSummary = summaryLabels.alert;
  }

  if (!slackAction) return summaryLabels.runs(triggerSummary);
  if (slackAction.target === 'thread') {
    return summaryLabels.runsAndPosts(triggerSummary, summaryLabels.thread);
  }
  if (slackAction.target === 'self') {
    return summaryLabels.runsAndPosts(triggerSummary, summaryLabels.directMessage);
  }
  return slackAction.destination
    ? summaryLabels.runsAndPosts(triggerSummary, formatChannel(slackAction.destination))
    : summaryLabels.runs(triggerSummary);
};

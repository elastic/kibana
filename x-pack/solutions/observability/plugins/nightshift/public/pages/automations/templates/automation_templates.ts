/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { AlertSeverity } from '@kbn/rule-data-utils';
import type { AutomationRequirement } from '../connections/types';
import {
  SLACK_THREAD_ACTION,
  createAutomationFormValues,
  createTriggerFormValues,
  type AutomationFormValues,
  type SlackActionFormValues,
  type TriggerFormValues,
} from '../flyouts/form/automation_form_values';

export interface AutomationTemplate {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly iconType: string;
  readonly triggerSummary: string;
  readonly triggerIconType: string;
  readonly requirements: readonly AutomationRequirement[];
  readonly toFormValues: () => AutomationFormValues;
}

type ScheduleTrigger = Extract<TriggerFormValues, { kind: 'every' }>;

const alertTrigger = (severities: AlertSeverity[]): TriggerFormValues => ({
  kind: 'alert',
  ruleNamePattern: '',
  ruleNames: [],
  ruleTags: [],
  severities,
  alertSources: [],
  alertSourceMode: 'include',
});

const scheduleTrigger = (overrides: Partial<ScheduleTrigger>): TriggerFormValues => ({
  ...(createTriggerFormValues('every') as ScheduleTrigger),
  ...overrides,
});

const CHANNEL_ACTION: SlackActionFormValues = { target: 'channel', destination: '' };
const SELF_ACTION: SlackActionFormValues = { target: 'self', destination: '' };

interface TemplateDefinition extends Omit<AutomationTemplate, 'toFormValues'> {
  readonly tags: readonly string[];
  readonly trigger: TriggerFormValues;
  readonly instructions: string;
  readonly dailyDispatchLimit?: string;
  readonly slackAction?: SlackActionFormValues;
}

const defineTemplate = (definition: TemplateDefinition): AutomationTemplate => {
  const { tags, trigger, instructions, dailyDispatchLimit, slackAction, ...card } = definition;
  return {
    ...card,
    toFormValues: () => ({
      ...createAutomationFormValues(),
      name: card.title,
      description: card.description,
      tags: ['template', ...tags],
      trigger: { ...trigger },
      instructions,
      ...(dailyDispatchLimit ? { dailyDispatchLimit } : {}),
      slackAction: slackAction ? { ...slackAction } : undefined,
    }),
  };
};

export const AUTOMATION_TEMPLATES: readonly AutomationTemplate[] = [
  defineTemplate({
    id: 'triage-alerts',
    title: i18n.translate('xpack.nightshift.automations.templates.triageAlerts.title', {
      defaultMessage: 'Triage new alerts',
    }),
    description: i18n.translate('xpack.nightshift.automations.templates.triageAlerts.description', {
      defaultMessage:
        'Investigate every critical or high alert and post the likely cause to Slack.',
    }),
    iconType: 'warning',
    triggerSummary: i18n.translate(
      'xpack.nightshift.automations.templates.triageAlerts.triggerSummary',
      { defaultMessage: 'When a critical or high alert fires' }
    ),
    triggerIconType: 'bell',
    requirements: ['slack'],
    tags: ['alerts'],
    trigger: alertTrigger(['critical', 'high']),
    slackAction: CHANNEL_ACTION,
    instructions: i18n.translate(
      'xpack.nightshift.automations.templates.triageAlerts.instructions',
      {
        defaultMessage:
          'Investigate the alert that triggered this run. Identify the affected service, when the problem started and what changed around that time, such as deployments, configuration changes or upstream dependency failures. Check related logs, traces and metrics to separate the root cause from its symptoms. Report the most likely cause with the evidence that supports it, how confident you are, and the first action an on-call engineer should take. Keep the summary short enough to read in a Slack message.',
      }
    ),
  }),
  defineTemplate({
    id: 'slack-alert-messages',
    title: i18n.translate('xpack.nightshift.automations.templates.slackAlertMessages.title', {
      defaultMessage: 'Investigate alerts posted in Slack',
    }),
    description: i18n.translate(
      'xpack.nightshift.automations.templates.slackAlertMessages.description',
      {
        defaultMessage:
          'Pick up alert messages from a channel and reply in the thread with what you find.',
      }
    ),
    iconType: 'logoSlack',
    triggerSummary: i18n.translate(
      'xpack.nightshift.automations.templates.slackAlertMessages.triggerSummary',
      { defaultMessage: 'When a message is posted in a channel' }
    ),
    triggerIconType: 'logoSlack',
    requirements: ['slack'],
    tags: ['slack'],
    trigger: createTriggerFormValues('slack_message'),
    slackAction: SLACK_THREAD_ACTION,
    instructions: i18n.translate(
      'xpack.nightshift.automations.templates.slackAlertMessages.instructions',
      {
        defaultMessage:
          'Read the Slack message that triggered this run and work out which service, host or alert it refers to. If the message is not about a production problem, say so briefly and stop. Otherwise investigate the current state of the affected system using logs, metrics and traces from the last hour, and look for recent changes that could explain it. Reply in the thread with the likely cause, the evidence you found and a suggested next step.',
      }
    ),
  }),
  defineTemplate({
    id: 'critical-alert-deep-dive',
    title: i18n.translate('xpack.nightshift.automations.templates.criticalDeepDive.title', {
      defaultMessage: 'Deep-dive critical alerts',
    }),
    description: i18n.translate(
      'xpack.nightshift.automations.templates.criticalDeepDive.description',
      {
        defaultMessage:
          'Run a thorough root-cause investigation on critical alerts and keep it in Nightshift.',
      }
    ),
    iconType: 'bug',
    triggerSummary: i18n.translate(
      'xpack.nightshift.automations.templates.criticalDeepDive.triggerSummary',
      { defaultMessage: 'When a critical alert fires' }
    ),
    triggerIconType: 'bell',
    requirements: [],
    tags: ['alerts'],
    trigger: alertTrigger(['critical']),
    dailyDispatchLimit: '10',
    instructions: i18n.translate(
      'xpack.nightshift.automations.templates.criticalDeepDive.instructions',
      {
        defaultMessage:
          'Perform a root-cause investigation of the critical alert that triggered this run. Build a timeline of the incident from the first anomalous signal to now, and map which services and dependencies are affected. Test at least two competing hypotheses against logs, traces and metrics, and say which ones you ruled out and why. Conclude with the most probable root cause, the blast radius, and concrete remediation steps ordered by urgency.',
      }
    ),
  }),
  defineTemplate({
    id: 'morning-briefing',
    title: i18n.translate('xpack.nightshift.automations.templates.morningBriefing.title', {
      defaultMessage: 'Morning health briefing',
    }),
    description: i18n.translate(
      'xpack.nightshift.automations.templates.morningBriefing.description',
      { defaultMessage: 'Start the day with an overnight summary of service health in Slack.' }
    ),
    iconType: 'sun',
    triggerSummary: i18n.translate(
      'xpack.nightshift.automations.templates.morningBriefing.triggerSummary',
      { defaultMessage: 'Weekdays at 9:00 AM' }
    ),
    triggerIconType: 'clock',
    requirements: ['slack'],
    tags: ['briefing'],
    trigger: scheduleTrigger({ unit: 'week', daysOfWeek: [1, 2, 3, 4, 5], time: '09:00' }),
    slackAction: CHANNEL_ACTION,
    instructions: i18n.translate(
      'xpack.nightshift.automations.templates.morningBriefing.instructions',
      {
        defaultMessage:
          'Prepare a health briefing covering the last 12 hours. List the alerts that fired and whether each one is still open, and flag any service whose error rate, latency or throughput deviated from its normal pattern. Mention deployments or configuration changes that landed overnight. Start with a one-line verdict on whether anything needs attention before standup, then list the top three items to look at, most urgent first.',
      }
    ),
  }),
  defineTemplate({
    id: 'deployment-health',
    title: i18n.translate('xpack.nightshift.automations.templates.deploymentHealth.title', {
      defaultMessage: 'Track deployment health',
    }),
    description: i18n.translate(
      'xpack.nightshift.automations.templates.deploymentHealth.description',
      {
        defaultMessage: 'Correlate recent merges and releases with error rate and latency changes.',
      }
    ),
    iconType: 'branch',
    triggerSummary: i18n.translate(
      'xpack.nightshift.automations.templates.deploymentHealth.triggerSummary',
      { defaultMessage: 'Every hour, 9 AM to 6 PM' }
    ),
    triggerIconType: 'clock',
    requirements: ['github', 'slack'],
    tags: ['deployments'],
    trigger: scheduleTrigger({
      unit: 'hour',
      betweenHours: true,
      startTime: '09:00',
      endTime: '18:00',
    }),
    slackAction: SELF_ACTION,
    instructions: i18n.translate(
      'xpack.nightshift.automations.templates.deploymentHealth.instructions',
      {
        defaultMessage:
          'Use the GitHub connector to find pull requests merged and releases published in the last hour. If there are none, stop without reporting. For each change, compare error rate and latency of the services it touches before and after the merge time. Report only the changes followed by a measurable regression, with the pull request, its author, the metric that moved and by how much. Message me with the result, and say plainly when everything looks healthy.',
      }
    ),
  }),
  defineTemplate({
    id: 'weekly-reliability-review',
    title: i18n.translate('xpack.nightshift.automations.templates.weeklyReview.title', {
      defaultMessage: 'Weekly reliability review',
    }),
    description: i18n.translate('xpack.nightshift.automations.templates.weeklyReview.description', {
      defaultMessage: 'Summarize the week: investigations, recurring alerts and noisy rules.',
    }),
    iconType: 'calendar',
    triggerSummary: i18n.translate(
      'xpack.nightshift.automations.templates.weeklyReview.triggerSummary',
      { defaultMessage: 'Mondays at 9:00 AM' }
    ),
    triggerIconType: 'clock',
    requirements: ['slack'],
    tags: ['reliability'],
    trigger: scheduleTrigger({ unit: 'week', daysOfWeek: [1], time: '09:00' }),
    slackAction: CHANNEL_ACTION,
    instructions: i18n.translate(
      'xpack.nightshift.automations.templates.weeklyReview.instructions',
      {
        defaultMessage:
          'Review the last seven days of reliability. Summarize the investigations Nightshift ran, grouped by service, and highlight the ones that were never resolved. Identify alerts that fired repeatedly and rules that were noisy, meaning they fired often without leading to action. Recommend which rules to tune or silence and which recurring problems deserve a permanent fix. End with a short list of follow-ups for the team to discuss this week.',
      }
    ),
  }),
  defineTemplate({
    id: 'error-spike-watch',
    title: i18n.translate('xpack.nightshift.automations.templates.errorSpikeWatch.title', {
      defaultMessage: 'Error spike watch',
    }),
    description: i18n.translate(
      'xpack.nightshift.automations.templates.errorSpikeWatch.description',
      { defaultMessage: 'Catch services whose error rate jumps compared with the previous day.' }
    ),
    iconType: 'chartLine',
    triggerSummary: i18n.translate(
      'xpack.nightshift.automations.templates.errorSpikeWatch.triggerSummary',
      { defaultMessage: 'Every hour' }
    ),
    triggerIconType: 'clock',
    requirements: [],
    tags: ['errors'],
    trigger: scheduleTrigger({ unit: 'hour' }),
    instructions: i18n.translate(
      'xpack.nightshift.automations.templates.errorSpikeWatch.instructions',
      {
        defaultMessage:
          'Compare the error rate of every service over the last hour with the same hour the previous day. Pick out services where the rate at least doubled and the volume is high enough to matter, ignoring services with only a handful of requests. For each one, find the dominant error types and the first time the increase appeared, and check for a deployment or dependency failure around then. If nothing stands out, finish without opening an investigation. Otherwise keep one concise finding per affected service.',
      }
    ),
  }),
  defineTemplate({
    id: 'on-call-handoff',
    title: i18n.translate('xpack.nightshift.automations.templates.onCallHandoff.title', {
      defaultMessage: 'On-call handoff',
    }),
    description: i18n.translate(
      'xpack.nightshift.automations.templates.onCallHandoff.description',
      {
        defaultMessage:
          'Hand the next on-call engineer the open investigations and unresolved alerts.',
      }
    ),
    iconType: 'users',
    triggerSummary: i18n.translate(
      'xpack.nightshift.automations.templates.onCallHandoff.triggerSummary',
      { defaultMessage: 'Every day at 5:00 PM' }
    ),
    triggerIconType: 'clock',
    requirements: ['slack'],
    tags: ['on-call'],
    trigger: scheduleTrigger({ unit: 'day', time: '17:00' }),
    slackAction: CHANNEL_ACTION,
    instructions: i18n.translate(
      'xpack.nightshift.automations.templates.onCallHandoff.instructions',
      {
        defaultMessage:
          'Write a handoff note for the next on-call engineer. List the investigations that are still open and the alerts that are still unresolved, each with its current status, the latest finding and what has already been tried. Call out anything that is getting worse or likely to page again in the next shift. Finish with the recommended first three things to check when the shift starts.',
      }
    ),
  }),
];

export const getAutomationTemplate = (id: string): AutomationTemplate | undefined =>
  AUTOMATION_TEMPLATES.find((template) => template.id === id);

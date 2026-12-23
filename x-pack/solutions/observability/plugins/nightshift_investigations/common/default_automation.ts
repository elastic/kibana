/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const DEFAULT_TRIAGE_AUTOMATION_ID = 'nightshift-alert-triage';

interface DefaultTriageAutomation {
  id: string;
  name: string;
  description: string;
  tags: string[];
  severities: Array<'critical' | 'high'>;
  promptTemplate: string;
  dailyDispatchLimit: number;
}

/** Investigates critical and high alerts in Kibana; posting to Slack is a later opt-in. */
export const DEFAULT_TRIAGE_AUTOMATION: DefaultTriageAutomation = {
  id: DEFAULT_TRIAGE_AUTOMATION_ID,
  name: i18n.translate('xpack.nightshiftInvestigations.defaultAutomation.name', {
    defaultMessage: 'Investigate high and critical alerts',
  }),
  description: i18n.translate('xpack.nightshiftInvestigations.defaultAutomation.description', {
    defaultMessage:
      'Investigate every critical or high alert. The results show in Kibana, and you can also post them to Slack.',
  }),
  tags: ['alerts'],
  severities: ['critical', 'high'],
  promptTemplate: i18n.translate('xpack.nightshiftInvestigations.defaultAutomation.instructions', {
    defaultMessage:
      'Investigate the alert that triggered this run. Identify the affected service, when the problem started and what changed around that time, such as deployments, configuration changes or upstream dependency failures. Check related logs, traces and metrics to separate the root cause from its symptoms. Report the most likely cause with the evidence that supports it, how confident you are, and the first action an on-call engineer should take.',
  }),
  dailyDispatchLimit: 20,
};

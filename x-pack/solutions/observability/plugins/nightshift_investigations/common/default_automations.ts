/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { SIGNIFICANT_EVENTS_ALERT_SOURCE } from '@kbn/significant-events-schema';

/** Tag that marks the automation the automatic setup creates, so it is found again on a re-run. */
export const DEFAULT_SIGNIFICANT_EVENTS_AUTOMATION_TAG = 'default-significant-events';

/** Lower severities stay manual: they are investigated from the significant events list. */
export const DEFAULT_SIGNIFICANT_EVENTS_AUTOMATION_SEVERITIES = ['high', 'critical'] as const;

/** Bounds the cost of a burst of events; the user can raise it on the automation. */
export const DEFAULT_SIGNIFICANT_EVENTS_AUTOMATION_DAILY_LIMIT = 10;

/** The part of a stored automation the equivalence check reads. */
export interface AutomationLike {
  tags?: string[];
  trigger: {
    rows: ReadonlyArray<{
      kind: string;
      severities?: string[];
      alertSources?: string[];
      alertSourceMode?: string;
    }>;
  };
}

/**
 * Whether an automation already investigates high and critical significant events: it carries the
 * setup tag, or has an alert trigger that takes significant events and covers both severities.
 * A trigger without a severity or source filter takes everything, so it counts.
 */
export const investigatesHighSeveritySignificantEvents = ({
  tags,
  trigger,
}: AutomationLike): boolean =>
  (tags ?? []).includes(DEFAULT_SIGNIFICANT_EVENTS_AUTOMATION_TAG) ||
  trigger.rows.some(({ kind, severities, alertSources, alertSourceMode }) => {
    if (kind !== 'alert') return false;
    const coversSeverities =
      !severities?.length ||
      DEFAULT_SIGNIFICANT_EVENTS_AUTOMATION_SEVERITIES.every((severity) =>
        severities.includes(severity)
      );
    const sources = alertSources ?? [];
    const takesSignificantEvents =
      sources.length === 0 ||
      sources.includes(SIGNIFICANT_EVENTS_ALERT_SOURCE) === (alertSourceMode !== 'exclude');
    return coversSeverities && takesSignificantEvents;
  });

/** The request body of the automation the automatic setup creates. */
export const getDefaultSignificantEventsAutomationBody = () => ({
  name: i18n.translate('xpack.nightshiftInvestigations.defaultAutomations.significantEvents.name', {
    defaultMessage: 'Investigate high and critical significant events',
  }),
  description: i18n.translate(
    'xpack.nightshiftInvestigations.defaultAutomations.significantEvents.description',
    {
      defaultMessage:
        'Starts an investigation for every new significant event of high or critical severity. Lower severities stay manual.',
    }
  ),
  tags: [DEFAULT_SIGNIFICANT_EVENTS_AUTOMATION_TAG],
  isEnabled: true,
  trigger: {
    rows: [
      {
        kind: 'alert' as const,
        severities: [...DEFAULT_SIGNIFICANT_EVENTS_AUTOMATION_SEVERITIES],
        alertSources: [SIGNIFICANT_EVENTS_ALERT_SOURCE],
        alertSourceMode: 'include' as const,
      },
    ],
  },
  execution: {
    promptTemplate: i18n.translate(
      'xpack.nightshiftInvestigations.defaultAutomations.significantEvents.instructions',
      {
        defaultMessage:
          'Investigate the significant event that triggered this run. Establish what is failing, since when and how far it reaches, and what changed around the time it started. Separate the likely root cause from its symptoms, with the evidence that supports each, and say how confident you are. Finish with the first action an on-call engineer should take.',
      }
    ),
  },
  completions: [],
  runtime: { dailyDispatchLimit: DEFAULT_SIGNIFICANT_EVENTS_AUTOMATION_DAILY_LIMIT },
});

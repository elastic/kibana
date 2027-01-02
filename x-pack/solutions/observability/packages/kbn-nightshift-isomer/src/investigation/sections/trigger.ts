/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { IconName } from '@kbn/isomer-components';
import type { NotifiableInvestigation } from '../types';
import type { Fact } from './context';

type TriggerType = NonNullable<NotifiableInvestigation['trigger']>['type'];

// Matches the subject labels in the investigation flyout, which the server cannot import.
const TRIGGER_TYPE_LABELS: Record<TriggerType, string> = {
  alert: i18n.translate('xpack.nightshiftIsomer.investigation.trigger.alert', {
    defaultMessage: 'Alert',
  }),
  significant_event: i18n.translate(
    'xpack.nightshiftIsomer.investigation.trigger.significantEvent',
    {
      defaultMessage: 'Significant event',
    }
  ),
  manual: i18n.translate('xpack.nightshiftIsomer.investigation.trigger.manual', {
    defaultMessage: 'Question',
  }),
  slack_thread: i18n.translate('xpack.nightshiftIsomer.investigation.trigger.slackThread', {
    defaultMessage: 'Slack',
  }),
};

// The investigation flyout's subject icons.
const TRIGGER_ICONS: Record<TriggerType, IconName> = {
  alert: 'warning',
  significant_event: 'sparkles',
  manual: 'question',
  slack_thread: 'logoSlack',
};

/** The trigger as two facts, so its icon sits beside its type. */
export const triggerFacts = (trigger: NotifiableInvestigation['trigger']): Fact[] => {
  if (!trigger) {
    return [];
  }
  const { type, title, automated } = trigger;
  const label = automated
    ? i18n.translate('xpack.nightshiftIsomer.investigation.automatedTriggerLabel', {
        defaultMessage: 'Trigger (automated)',
      })
    : i18n.translate('xpack.nightshiftIsomer.investigation.triggerLabel', {
        defaultMessage: 'Trigger',
      });
  const typeLabel = TRIGGER_TYPE_LABELS[type];
  return [
    { text: label },
    { text: title ? `${typeLabel}: ${title}` : typeLabel, icon: TRIGGER_ICONS[type] },
  ];
};

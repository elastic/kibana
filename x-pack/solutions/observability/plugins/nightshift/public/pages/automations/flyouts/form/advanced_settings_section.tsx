/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiAccordion, EuiSpacer, EuiTitle, useGeneratedHtmlId } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  getScheduledRunsPerDay,
  isSlackTrigger,
  type TriggerFormValues,
} from './automation_form_values';
import { DailyLimitField, needsDailyLimitAttention } from './triggers/daily_limit_field';
import { triggerLabels } from './triggers/translations';

const advancedSettingsLabel = i18n.translate(
  'xpack.nightshift.automations.flyout.advancedSettings',
  { defaultMessage: 'Advanced settings' }
);

/** Collapsed by default; opens, and stays open, once the daily limit needs attention. */
export const AdvancedSettingsSection = ({
  trigger,
  dailyDispatchLimit,
  onDailyDispatchLimitChange,
  usedToday,
  savedLimit,
  onRaiseLimit,
  readOnly,
}: {
  trigger: TriggerFormValues;
  dailyDispatchLimit: string;
  onDailyDispatchLimitChange: (value: string) => void;
  usedToday?: number;
  savedLimit?: number;
  onRaiseLimit?: (limit: number) => void;
  readOnly: boolean;
}) => {
  const accordionId = useGeneratedHtmlId({ prefix: 'automationAdvancedSettings' });
  const [isOpen, setIsOpen] = useState(false);
  const scheduledRunsPerDay = getScheduledRunsPerDay(trigger);
  const needsAttention = needsDailyLimitAttention({
    value: dailyDispatchLimit,
    usedToday,
    scheduledRunsPerDay,
  });
  if (needsAttention && !isOpen) setIsOpen(true);

  return (
    <EuiAccordion
      id={accordionId}
      buttonContent={
        <EuiTitle size="xs">
          <h3>{advancedSettingsLabel}</h3>
        </EuiTitle>
      }
      forceState={isOpen ? 'open' : 'closed'}
      onToggle={setIsOpen}
      data-test-subj="automationAdvancedSettings"
    >
      <EuiSpacer size="s" />
      <DailyLimitField
        value={dailyDispatchLimit}
        helpText={
          isSlackTrigger(trigger) ? triggerLabels.slackDailyLimitHelp : triggerLabels.dailyLimitHelp
        }
        onChange={onDailyDispatchLimitChange}
        usedToday={usedToday}
        savedLimit={savedLimit}
        onRaiseLimit={onRaiseLimit}
        readOnly={readOnly}
        scheduledRunsPerDay={scheduledRunsPerDay}
      />
    </EuiAccordion>
  );
};

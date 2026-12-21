/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { getEbtProps } from '@kbn/ebt-click';
import { EuiButton, EuiPanel, EuiSpacer, EuiText } from '@elastic/eui';
import {
  NIGHTSHIFT_EBT_ACTIONS,
  NIGHTSHIFT_EBT_ELEMENTS,
} from '../../../../../common/ebt_constants';
import {
  createTriggerFormValues,
  getScheduledRunsPerDay,
  isSlackTrigger,
  type TriggerFormValues,
} from '../automation_form_values';
import { DailyLimitField } from './daily_limit_field';
import { AlertTriggerEditor } from './editors/alert_trigger_editor';
import { SignificantEventTriggerEditor } from './editors/significant_event_trigger_editor';
import { EveryTriggerEditor } from './editors/every_trigger_editor';
import { SlackTriggerEditor } from './editors/slack_trigger_editor';
import { triggerLabels } from './translations';
import { TriggerPicker } from './trigger_picker';
import { TriggerRow } from './trigger_row';
import { SectionHeader } from '../section_header';
import { AutomationInstructions } from '../instructions/automation_instructions';

export const AutomationTriggerSection = ({
  trigger,
  instructions,
  onInstructionsChange,
  dailyDispatchLimit,
  onTriggerChange,
  onDailyDispatchLimitChange,
  usedToday,
  savedLimit,
  onRaiseLimit,
  showValidationErrors = false,
  lockTrigger = false,
  readOnly = false,
}: {
  trigger?: TriggerFormValues;
  instructions: string;
  onInstructionsChange: (instructions: string) => void;
  dailyDispatchLimit: string;
  onTriggerChange: (trigger?: TriggerFormValues) => void;
  onDailyDispatchLimitChange: (value: string) => void;
  usedToday?: number;
  savedLimit?: number;
  onRaiseLimit?: (limit: number) => void;
  showValidationErrors?: boolean;
  lockTrigger?: boolean;
  readOnly?: boolean;
}) => {
  const [stashedTriggers, setStashedTriggers] = useState<
    Partial<Record<TriggerFormValues['kind'], TriggerFormValues>>
  >({});
  const selectTrigger = (kind: TriggerFormValues['kind']) => {
    if (trigger?.kind === kind) return;
    if (trigger) setStashedTriggers((stash) => ({ ...stash, [trigger.kind]: trigger }));
    onTriggerChange(stashedTriggers[kind] ?? createTriggerFormValues(kind));
  };

  return (
    <>
      <SectionHeader title={triggerLabels.triggers} />
      {trigger && isSlackTrigger(trigger) && (
        <EuiText size="xs" color="subdued" data-test-subj="automationSlackTriggerMentionHelp">
          {triggerLabels.slackMentionHelp}
        </EuiText>
      )}
      <EuiSpacer size="s" />
      <EuiPanel hasBorder hasShadow={false} paddingSize={trigger && !readOnly ? 's' : 'm'}>
        {!trigger && (
          <>
            <EuiText size="s" color="subdued">
              {readOnly ? triggerLabels.noTrigger : triggerLabels.empty}
            </EuiText>
            {!readOnly && <EuiSpacer size="s" />}
            {!readOnly && (
              <TriggerPicker
                onSelect={selectTrigger}
                button={(toggle) => (
                  <EuiButton
                    size="s"
                    iconType="plus"
                    color="text"
                    onClick={toggle}
                    data-test-subj="automationAddTrigger"
                    {...getEbtProps({
                      action: NIGHTSHIFT_EBT_ACTIONS.ADD_AUTOMATION_TRIGGER,
                      element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_FORM,
                    })}
                  >
                    {triggerLabels.addTrigger}
                  </EuiButton>
                )}
              />
            )}
          </>
        )}
        {trigger && (
          <TriggerRow
            trigger={trigger}
            onSelect={selectTrigger}
            onRemove={() => onTriggerChange(undefined)}
            readOnly={readOnly || lockTrigger}
          >
            {trigger.kind === 'alert' && (
              <AlertTriggerEditor
                trigger={trigger}
                onChange={onTriggerChange}
                readOnly={readOnly}
              />
            )}
            {trigger.kind === 'significant_event' && (
              <SignificantEventTriggerEditor
                trigger={trigger}
                onChange={onTriggerChange}
                readOnly={readOnly}
              />
            )}
            {trigger.kind === 'every' && (
              <EveryTriggerEditor
                trigger={trigger}
                onChange={onTriggerChange}
                readOnly={readOnly}
              />
            )}
            {isSlackTrigger(trigger) && (
              <SlackTriggerEditor
                trigger={trigger}
                onChange={onTriggerChange}
                readOnly={readOnly}
              />
            )}
          </TriggerRow>
        )}
        {trigger && (
          <DailyLimitField
            value={dailyDispatchLimit}
            helpText={
              isSlackTrigger(trigger)
                ? triggerLabels.slackDailyLimitHelp
                : triggerLabels.dailyLimitHelp
            }
            onChange={onDailyDispatchLimitChange}
            usedToday={usedToday}
            savedLimit={savedLimit}
            onRaiseLimit={onRaiseLimit}
            readOnly={readOnly}
            scheduledRunsPerDay={getScheduledRunsPerDay(trigger)}
          />
        )}
        {trigger && (
          <>
            <EuiSpacer size="m" />
            <AutomationInstructions
              key={trigger.kind}
              trigger={trigger}
              instructions={instructions}
              onInstructionsChange={onInstructionsChange}
              showValidationErrors={showValidationErrors}
              readOnly={readOnly}
            />
          </>
        )}
      </EuiPanel>
    </>
  );
};

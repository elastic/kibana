/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiAccordion,
  EuiFieldText,
  EuiFormRow,
  EuiSpacer,
  EuiText,
  EuiTextArea,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  isSlackTrigger,
  SLACK_THREAD_ACTION,
  type AutomationFormValues,
  type TriggerFormValues,
} from './automation_form_values';
import { AutomationActionsSection } from './actions/automation_actions_section';
import { AdvancedSettingsSection } from './advanced_settings_section';
import { AutomationInstructions } from './instructions/automation_instructions';
import { AutomationTriggerSection } from './triggers/trigger_section';
import { AutomationTagsField, tagLabels } from './tags_field';
import { FormSection, SectionHeader } from './section_header';

const labels = {
  name: i18n.translate('xpack.nightshift.automations.flyout.nameLabel', { defaultMessage: 'Name' }),
  nameRequired: i18n.translate('xpack.nightshift.automations.flyout.nameRequired', {
    defaultMessage: 'Give this automation a name.',
  }),
  namePlaceholder: i18n.translate('xpack.nightshift.automations.flyout.namePlaceholder', {
    defaultMessage: 'Name this automation',
  }),
  description: i18n.translate('xpack.nightshift.automations.descriptionLabel', {
    defaultMessage: 'Description',
  }),
  optional: i18n.translate('xpack.nightshift.automations.flyout.optional', {
    defaultMessage: 'Optional',
  }),
  descriptionPlaceholder: i18n.translate('xpack.nightshift.automations.descriptionPlaceholder', {
    defaultMessage: 'What does this automation do?',
  }),
  moreDetails: i18n.translate('xpack.nightshift.automations.flyout.moreDetails', {
    defaultMessage: 'More details',
  }),
  stepTrigger: i18n.translate('xpack.nightshift.automations.flyout.stepTrigger', {
    defaultMessage: 'When should it run?',
  }),
  stepInstructions: i18n.translate('xpack.nightshift.automations.flyout.stepInstructions', {
    defaultMessage: 'What should Nightshift do?',
  }),
  stepDestination: i18n.translate('xpack.nightshift.automations.flyout.stepDestination', {
    defaultMessage: 'Where should results go?',
  }),
};

export const AutomationFormBody = ({
  values,
  tagSuggestions,
  isNameInvalid,
  showValidationErrors = false,
  readOnly = false,
  showIdentityFields = true,
  grouped = false,
  usedToday,
  savedLimit,
  onRaiseLimit,
  onChange,
}: {
  values: AutomationFormValues;
  tagSuggestions: string[];
  isNameInvalid: boolean;
  showValidationErrors?: boolean;
  readOnly?: boolean;
  showIdentityFields?: boolean;
  grouped?: boolean;
  usedToday?: number;
  savedLimit?: number;
  onRaiseLimit?: (limit: number) => void;
  onChange: (changes: Partial<AutomationFormValues>) => void;
}) => {
  const detailsId = useGeneratedHtmlId({ prefix: 'automationMoreDetails' });
  const getActionForTrigger = (trigger?: TriggerFormValues): Partial<AutomationFormValues> => {
    if (trigger && isSlackTrigger(trigger)) return { slackAction: SLACK_THREAD_ACTION };
    if (values.slackAction?.target === 'thread') return { slackAction: undefined };
    return {};
  };

  const nameField = (
    <EuiFormRow
      fullWidth
      label={labels.name}
      isInvalid={isNameInvalid}
      error={isNameInvalid ? labels.nameRequired : undefined}
    >
      <EuiFieldText
        fullWidth
        compressed
        value={values.name}
        disabled={readOnly}
        placeholder={labels.namePlaceholder}
        isInvalid={isNameInvalid}
        onChange={(event) => onChange({ name: event.target.value })}
        data-test-subj="automationName"
      />
    </EuiFormRow>
  );

  const descriptionField = (
    <EuiFormRow
      fullWidth
      label={labels.description}
      labelAppend={
        <EuiText size="xs" color="subdued">
          {labels.optional}
        </EuiText>
      }
    >
      <EuiTextArea
        fullWidth
        compressed
        rows={3}
        resize="vertical"
        maxLength={200}
        placeholder={labels.descriptionPlaceholder}
        value={values.description}
        disabled={readOnly}
        onChange={(event) => onChange({ description: event.target.value })}
        onBlur={(event) => onChange({ description: event.target.value.trim() })}
        data-test-subj="automationDescription"
      />
    </EuiFormRow>
  );

  const tagsField = (
    <EuiFormRow
      fullWidth
      label={tagLabels.tags}
      labelAppend={
        <EuiText size="xs" color="subdued">
          {labels.optional}
        </EuiText>
      }
    >
      <AutomationTagsField
        tags={values.tags}
        suggestions={tagSuggestions}
        onChange={(tags) => onChange({ tags })}
        disabled={readOnly}
      />
    </EuiFormRow>
  );

  const triggerProps = {
    trigger: values.trigger,
    onTriggerChange: (trigger?: TriggerFormValues) =>
      onChange({ trigger, ...getActionForTrigger(trigger) }),
    readOnly,
  };
  const actionProps = {
    slackAction: values.slackAction,
    onSlackActionChange: (slackAction: AutomationFormValues['slackAction']) =>
      onChange({ slackAction }),
    readOnly,
  };

  const instructionsSection = values.trigger && (
    <FormSection>
      <SectionHeader
        title={labels.stepInstructions}
        stepMarker={grouped ? { step: 2, iconType: 'comment' } : undefined}
      />
      <EuiSpacer size="s" />
      <AutomationInstructions
        key={values.trigger.kind}
        trigger={values.trigger}
        instructions={values.instructions}
        onInstructionsChange={(instructions) => onChange({ instructions })}
        showValidationErrors={showValidationErrors}
        readOnly={readOnly}
      />
    </FormSection>
  );

  const advancedSection = values.trigger && (
    <FormSection>
      <AdvancedSettingsSection
        trigger={values.trigger}
        dailyDispatchLimit={values.dailyDispatchLimit}
        onDailyDispatchLimitChange={(dailyDispatchLimit) => onChange({ dailyDispatchLimit })}
        usedToday={usedToday}
        savedLimit={savedLimit}
        onRaiseLimit={onRaiseLimit}
        readOnly={readOnly}
      />
    </FormSection>
  );

  if (grouped) {
    return (
      <>
        {showIdentityFields && (
          <>
            {nameField}
            <EuiSpacer size="s" />
            <EuiAccordion
              id={detailsId}
              buttonContent={labels.moreDetails}
              initialIsOpen={Boolean(values.description || values.tags.length)}
              data-test-subj="automationMoreDetails"
            >
              <EuiSpacer size="s" />
              {descriptionField}
              <EuiSpacer size="m" />
              {tagsField}
            </EuiAccordion>
            <EuiSpacer size="m" />
          </>
        )}
        <FormSection>
          <AutomationTriggerSection
            {...triggerProps}
            title={labels.stepTrigger}
            stepMarker={{ step: 1, iconType: 'clock' }}
          />
        </FormSection>
        {instructionsSection}
        <FormSection>
          <AutomationActionsSection
            {...actionProps}
            title={labels.stepDestination}
            stepMarker={{ step: 3, iconType: 'logoSlack' }}
          />
        </FormSection>
        {advancedSection}
      </>
    );
  }

  return (
    <>
      {showIdentityFields && nameField}
      {showIdentityFields && <EuiSpacer size="m" />}
      {showIdentityFields && descriptionField}
      {showIdentityFields && <EuiSpacer size="m" />}
      {showIdentityFields && tagsField}
      {showIdentityFields && <EuiSpacer size="s" />}
      <FormSection>
        <AutomationTriggerSection {...triggerProps} />
      </FormSection>
      {instructionsSection}
      <FormSection>
        <AutomationActionsSection {...actionProps} />
      </FormSection>
      {advancedSection}
    </>
  );
};

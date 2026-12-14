/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiColorPicker,
  EuiComboBox,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiSpacer,
  EuiText,
  EuiTextArea,
} from '@elastic/eui';
import { Controller, useFormContext } from 'react-hook-form';
import { useAgentLabels } from '../../../hooks/agents/use_agent_labels';
import { isValidAgentAvatarColor } from '../../../utils/color';
import { truncateAvatarSymbol } from '../edit/agent_form_validation';
import { labels } from '../../../utils/i18n';
import { AgentSettingsSection } from './settings_section';
import type { AgentSettingsFormValues } from './types';

const { editDetails: sectionLabels } = labels.agentOverview;

interface IdentificationSectionProps {
  /** Renders the Agent ID field first. The id can only be typed while the agent is being created. */
  agentIdField?: { isEditable: boolean };
  isDisabled?: boolean;
}

/** The form values of a form that also has an `id` field (the full-page agent form). */
type FormValuesWithId = AgentSettingsFormValues & { id: string };

export const IdentificationSection: React.FC<IdentificationSectionProps> = ({
  agentIdField,
  isDisabled = false,
}) => {
  const { control, formState } = useFormContext<FormValuesWithId>();
  const { labels: existingLabels, isLoading: labelsLoading } = useAgentLabels();

  return (
    <AgentSettingsSection
      title={sectionLabels.identificationTitle}
      description={sectionLabels.identificationDescription}
      data-test-subj="agentSettingsIdentificationSection"
    >
      {agentIdField && (
        <EuiFormRow
          label={sectionLabels.agentIdLabel}
          helpText={sectionLabels.agentIdHelpText}
          isInvalid={!!formState.errors.id}
          error={formState.errors.id?.message}
          fullWidth
        >
          <Controller
            name="id"
            control={control}
            render={({ field: { ref, ...rest } }) => (
              <EuiFieldText
                {...rest}
                inputRef={ref}
                disabled={isDisabled || !agentIdField.isEditable}
                placeholder={agentIdField.isEditable ? sectionLabels.agentIdPlaceholder : ''}
                isInvalid={!!formState.errors.id}
                aria-label={sectionLabels.agentIdAriaLabel}
                data-test-subj="agentSettingsIdInput"
                fullWidth
              />
            )}
          />
        </EuiFormRow>
      )}

      <EuiFormRow
        label={sectionLabels.nameLabel}
        isInvalid={!!formState.errors.name}
        error={formState.errors.name?.message}
        fullWidth
      >
        <Controller
          name="name"
          control={control}
          rules={{ required: sectionLabels.nameRequired }}
          render={({ field: { ref, ...rest } }) => (
            <EuiFieldText
              {...rest}
              inputRef={ref}
              disabled={isDisabled}
              isInvalid={!!formState.errors.name}
              data-test-subj="agentSettingsDisplayNameInput"
              aria-label={sectionLabels.nameLabel}
              fullWidth
            />
          )}
        />
      </EuiFormRow>

      <EuiFormRow
        label={sectionLabels.descriptionLabel}
        isInvalid={!!formState.errors.description}
        error={formState.errors.description?.message}
        fullWidth
      >
        <Controller
          name="description"
          control={control}
          rules={{ required: sectionLabels.descriptionRequired }}
          render={({ field: { ref, ...rest } }) => (
            <EuiTextArea
              {...rest}
              inputRef={ref}
              rows={3}
              disabled={isDisabled}
              isInvalid={!!formState.errors.description}
              data-test-subj="agentSettingsDescriptionInput"
              aria-label={sectionLabels.descriptionLabel}
              fullWidth
            />
          )}
        />
      </EuiFormRow>

      <EuiSpacer size="m" />

      <EuiFlexGroup gutterSize="l" responsive={false}>
        <EuiFlexItem>
          <EuiFormRow
            label={sectionLabels.avatarSymbolLabel}
            labelAppend={
              <EuiText size="xs" color="subdued">
                {labels.common.optional}
              </EuiText>
            }
            isInvalid={!!formState.errors.avatar_symbol}
            error={formState.errors.avatar_symbol?.message}
            fullWidth
          >
            <Controller
              name="avatar_symbol"
              control={control}
              render={({ field: { ref, ...rest } }) => (
                <EuiFieldText
                  {...rest}
                  onChange={(e) => rest.onChange(truncateAvatarSymbol(e.target.value))}
                  inputRef={ref}
                  disabled={isDisabled}
                  placeholder={sectionLabels.avatarSymbolPlaceholder}
                  data-test-subj="agentSettingsAvatarSymbolInput"
                  aria-label={sectionLabels.avatarSymbolLabel}
                  fullWidth
                />
              )}
            />
          </EuiFormRow>
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiFormRow
            label={sectionLabels.avatarColorLabel}
            labelAppend={
              <EuiText size="xs" color="subdued">
                {labels.common.optional}
              </EuiText>
            }
            isInvalid={!!formState.errors.avatar_color}
            error={formState.errors.avatar_color?.message}
            fullWidth
          >
            <Controller
              name="avatar_color"
              control={control}
              rules={{
                validate: (value) => {
                  if (!value) return true;
                  return isValidAgentAvatarColor(value) || sectionLabels.avatarColorInvalid;
                },
              }}
              render={({ field: { onChange, value } }) => (
                <EuiColorPicker
                  onChange={onChange}
                  color={value}
                  disabled={isDisabled}
                  placeholder={sectionLabels.avatarColorPlaceholder}
                  fullWidth
                  data-test-subj="agentSettingsAvatarColorPicker"
                  aria-label={sectionLabels.avatarColorLabel}
                />
              )}
            />
          </EuiFormRow>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="m" />
      <EuiFormRow
        label={sectionLabels.labelsLabel}
        labelAppend={
          <EuiText size="xs" color="subdued">
            {labels.common.optional}
          </EuiText>
        }
        fullWidth
      >
        <Controller
          name="labels"
          control={control}
          render={({ field }) => (
            <EuiComboBox
              aria-label={sectionLabels.labelsAriaLabel}
              placeholder={sectionLabels.labelsPlaceholder}
              fullWidth
              selectedOptions={(field.value || []).map((label: string) => ({ label }))}
              options={existingLabels.map((label) => ({ label }))}
              onCreateOption={(searchValue: string) => {
                const newLabel = searchValue.trim();
                if (!newLabel) return;
                field.onChange(Array.from(new Set([...(field.value || []), newLabel])));
              }}
              onChange={(options) => field.onChange(options.map((option) => option.label))}
              isDisabled={isDisabled || labelsLoading}
              isLoading={labelsLoading}
              isClearable
              data-test-subj="agentSettingsLabelsComboBox"
            />
          )}
        />
      </EuiFormRow>
    </AgentSettingsSection>
  );
};

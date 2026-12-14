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
import type { EditDetailsFormData } from './types';

const { editDetails: flyoutLabels } = labels.agentOverview;

export const IdentificationSection: React.FC = () => {
  const { control, formState } = useFormContext<EditDetailsFormData>();
  const { labels: existingLabels, isLoading: labelsLoading } = useAgentLabels();

  return (
    <AgentSettingsSection
      title={flyoutLabels.identificationTitle}
      description={flyoutLabels.identificationDescription}
      data-test-subj="editDetailsIdentificationSection"
    >
      <EuiFormRow
        label={flyoutLabels.nameLabel}
        isInvalid={!!formState.errors.name}
        error={formState.errors.name?.message}
        fullWidth
      >
        <Controller
          name="name"
          control={control}
          rules={{ required: flyoutLabels.nameRequired }}
          render={({ field: { ref, ...rest } }) => (
            <EuiFieldText
              {...rest}
              inputRef={ref}
              isInvalid={!!formState.errors.name}
              data-test-subj="editDetailsNameInput"
              aria-label={flyoutLabels.nameLabel}
              fullWidth
            />
          )}
        />
      </EuiFormRow>

      <EuiFormRow
        label={flyoutLabels.descriptionLabel}
        isInvalid={!!formState.errors.description}
        error={formState.errors.description?.message}
        fullWidth
      >
        <Controller
          name="description"
          control={control}
          rules={{ required: flyoutLabels.descriptionRequired }}
          render={({ field: { ref, ...rest } }) => (
            <EuiTextArea
              {...rest}
              inputRef={ref}
              rows={3}
              isInvalid={!!formState.errors.description}
              data-test-subj="editDetailsDescriptionInput"
              aria-label={flyoutLabels.descriptionLabel}
              fullWidth
            />
          )}
        />
      </EuiFormRow>

      <EuiSpacer size="m" />

      <EuiFlexGroup gutterSize="l" responsive={false}>
        <EuiFlexItem>
          <EuiFormRow
            label={flyoutLabels.avatarSymbolLabel}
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
                  placeholder={flyoutLabels.avatarSymbolPlaceholder}
                  data-test-subj="editDetailsAvatarSymbolInput"
                  aria-label={flyoutLabels.avatarSymbolLabel}
                  fullWidth
                />
              )}
            />
          </EuiFormRow>
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiFormRow
            label={flyoutLabels.avatarColorLabel}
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
                  return isValidAgentAvatarColor(value) || flyoutLabels.avatarColorInvalid;
                },
              }}
              render={({ field: { onChange, value } }) => (
                <EuiColorPicker
                  onChange={onChange}
                  color={value}
                  placeholder={flyoutLabels.avatarColorPlaceholder}
                  fullWidth
                  data-test-subj="editDetailsAvatarColorPicker"
                  aria-label={flyoutLabels.avatarColorLabel}
                />
              )}
            />
          </EuiFormRow>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="m" />
      <EuiFormRow
        label={flyoutLabels.tagsTitle}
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
              aria-label={flyoutLabels.tagsLabel}
              placeholder={flyoutLabels.tagsDescription}
              fullWidth
              selectedOptions={(field.value || []).map((label: string) => ({ label }))}
              options={existingLabels.map((label) => ({ label }))}
              onCreateOption={(searchValue: string) => {
                const newLabel = searchValue.trim();
                if (!newLabel) return;
                field.onChange(Array.from(new Set([...(field.value || []), newLabel])));
              }}
              onChange={(options) => field.onChange(options.map((option) => option.label))}
              isLoading={labelsLoading}
              isClearable
              data-test-subj="editDetailsTagsComboBox"
            />
          )}
        />
      </EuiFormRow>
    </AgentSettingsSection>
  );
};

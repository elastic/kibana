/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiComboBox,
  EuiFieldText,
  EuiFormRow,
  EuiRadioGroup,
  EuiText,
  EuiTextArea,
  type EuiComboBoxOptionOption,
} from '@elastic/eui';
import { EXTERNAL_SOURCE_TYPES, type ExternalSourceType } from '@kbn/alerting-v2-schemas';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { Controller, useFormContext } from 'react-hook-form';
import { optionalLabel } from '../action_policy/form/components/optional_label';
import {
  EXTERNAL_SOURCE_KINDS,
  EXTERNAL_SOURCE_KIND_DETAILS,
  EXTERNAL_SOURCE_TYPE_LABELS,
  type ExternalSourceFormState,
} from './types';

const FIXED_AFTER_CREATION_HELP = i18n.translate(
  'xpack.alertingV2.externalSources.form.fixedAfterCreationHelp',
  { defaultMessage: 'Cannot be changed after the source is connected.' }
);

const TYPE_OPTIONS: Array<EuiComboBoxOptionOption<ExternalSourceType>> = EXTERNAL_SOURCE_TYPES.map(
  (type) => ({ label: EXTERNAL_SOURCE_TYPE_LABELS[type], value: type })
);

const KIND_RADIO_OPTIONS = EXTERNAL_SOURCE_KINDS.map((kind) => {
  const { label, description } = EXTERNAL_SOURCE_KIND_DETAILS[kind];
  return {
    id: kind,
    label: (
      <>
        <EuiText size="s">
          <strong>{label}</strong>
        </EuiText>
        <EuiText size="xs" color="subdued">
          {description}
        </EuiText>
      </>
    ),
  };
});

interface ExternalSourceFormProps {
  isDisabled?: boolean;
}

export const ExternalSourceForm = ({ isDisabled = false }: ExternalSourceFormProps) => {
  const { control } = useFormContext<ExternalSourceFormState>();

  return (
    <>
      <Controller
        name="type"
        control={control}
        render={({ field: { value, onChange, onBlur }, fieldState: { error } }) => (
          <EuiFormRow
            label={i18n.translate('xpack.alertingV2.externalSources.form.type', {
              defaultMessage: 'Source type',
            })}
            helpText={FIXED_AFTER_CREATION_HELP}
            fullWidth
            isInvalid={!!error}
            error={error?.message}
          >
            <EuiComboBox<ExternalSourceType>
              fullWidth
              isClearable={false}
              isDisabled={isDisabled}
              isInvalid={!!error}
              data-test-subj="externalSourceTypeInput"
              placeholder={i18n.translate(
                'xpack.alertingV2.externalSources.form.type.placeholder',
                {
                  defaultMessage: 'Search sources',
                }
              )}
              singleSelection={{ asPlainText: true }}
              options={TYPE_OPTIONS}
              selectedOptions={TYPE_OPTIONS.filter((option) => option.value === value)}
              onChange={(options) => onChange(options[0]?.value ?? null)}
              onBlur={onBlur}
            />
          </EuiFormRow>
        )}
      />
      <Controller
        name="kind"
        control={control}
        render={({ field: { value, onChange } }) => (
          <EuiFormRow
            label={i18n.translate('xpack.alertingV2.externalSources.form.kind', {
              defaultMessage: 'Incoming events',
            })}
            helpText={FIXED_AFTER_CREATION_HELP}
            fullWidth
          >
            <EuiRadioGroup
              name="externalSourceKind"
              options={KIND_RADIO_OPTIONS}
              idSelected={value}
              disabled={isDisabled}
              data-test-subj="externalSourceKindInput"
              onChange={(id) => {
                const kind = EXTERNAL_SOURCE_KINDS.find((candidate) => candidate === id);
                if (kind) {
                  onChange(kind);
                }
              }}
            />
          </EuiFormRow>
        )}
      />
      <Controller
        name="name"
        control={control}
        render={({ field: { ref, ...field }, fieldState: { error } }) => (
          <EuiFormRow
            label={i18n.translate('xpack.alertingV2.externalSources.form.name', {
              defaultMessage: 'Name',
            })}
            helpText={i18n.translate('xpack.alertingV2.externalSources.form.name.help', {
              defaultMessage: 'Shown in Alerts and in this sources list.',
            })}
            fullWidth
            isInvalid={!!error}
            error={error?.message}
          >
            <EuiFieldText
              {...field}
              inputRef={ref}
              fullWidth
              disabled={isDisabled}
              isInvalid={!!error}
              data-test-subj="externalSourceNameInput"
              placeholder={i18n.translate(
                'xpack.alertingV2.externalSources.form.name.placeholder',
                {
                  defaultMessage: 'e.g. Datadog production',
                }
              )}
            />
          </EuiFormRow>
        )}
      />
      <Controller
        name="description"
        control={control}
        render={({ field: { ref, ...field }, fieldState: { error } }) => (
          <EuiFormRow
            label={i18n.translate('xpack.alertingV2.externalSources.form.description', {
              defaultMessage: 'Description',
            })}
            labelAppend={optionalLabel}
            fullWidth
            isInvalid={!!error}
            error={error?.message}
          >
            <EuiTextArea
              {...field}
              inputRef={ref}
              fullWidth
              rows={3}
              disabled={isDisabled}
              isInvalid={!!error}
              data-test-subj="externalSourceDescriptionInput"
              placeholder={i18n.translate(
                'xpack.alertingV2.externalSources.form.description.placeholder',
                { defaultMessage: 'Who owns this connection and what it covers' }
              )}
            />
          </EuiFormRow>
        )}
      />
    </>
  );
};

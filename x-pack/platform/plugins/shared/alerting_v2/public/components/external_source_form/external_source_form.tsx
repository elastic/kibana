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
  EuiTextArea,
  type EuiComboBoxOptionOption,
} from '@elastic/eui';
import {
  EXTERNAL_SOURCE_TYPES,
  MAX_DESCRIPTION_LENGTH,
  MAX_NAME_LENGTH,
  type ExternalSourceType,
} from '@kbn/alerting-v2-schemas';
import { KindSelect, RoutingTagsInput, validateTags } from '@kbn/alerting-v2-rule-form';
import { CoreStart, useService } from '@kbn/core-di-browser';
import { i18n } from '@kbn/i18n';
import React, { useEffect, useMemo } from 'react';
import { Controller, useFormContext, useWatch } from 'react-hook-form';
import { useFetchExternalSourceTypes } from '../../hooks/use_fetch_external_source_types';
import { getAvailableExternalSourceTypes } from '../../lib/external_sources/get_available_external_source_types';
import { optionalLabel } from '../action_policy/form/components/optional_label';
import { EXTERNAL_SOURCE_TYPE_LABELS, type ExternalSourceFormState } from './types';

const FIXED_AFTER_CREATION_HELP = i18n.translate(
  'xpack.alertingV2.externalSources.form.fixedAfterCreationHelp',
  { defaultMessage: 'Cannot be changed after the source is connected.' }
);

interface ExternalSourceFormProps {
  isDisabled?: boolean;
  isEditMode?: boolean;
}

export const ExternalSourceForm = ({
  isDisabled = false,
  isEditMode = false,
}: ExternalSourceFormProps) => {
  const { control, setValue } = useFormContext<ExternalSourceFormState>();
  const http = useService(CoreStart('http'));
  const kind = useWatch({ control, name: 'kind' });
  const selectedType = useWatch({ control, name: 'type' });
  const { data: typeAvailability } = useFetchExternalSourceTypes({ enabled: !isEditMode });
  // Edit keeps the type chosen at creation, even when that type is no longer available.
  const typeOptions: Array<EuiComboBoxOptionOption<ExternalSourceType>> = useMemo(() => {
    const types = isEditMode
      ? EXTERNAL_SOURCE_TYPES
      : getAvailableExternalSourceTypes(typeAvailability);
    return types.map((type) => ({ label: EXTERNAL_SOURCE_TYPE_LABELS[type], value: type }));
  }, [isEditMode, typeAvailability]);

  useEffect(() => {
    if (isEditMode || typeAvailability === undefined || selectedType === null) {
      return;
    }
    if (typeOptions.every((option) => option.value !== selectedType)) {
      setValue('type', null, { shouldValidate: true });
    }
  }, [isEditMode, selectedType, setValue, typeAvailability, typeOptions]);

  return (
    <>
      <Controller
        name="type"
        control={control}
        rules={{
          validate: (type) =>
            type !== null ||
            i18n.translate('xpack.alertingV2.externalSources.form.type.required', {
              defaultMessage: 'Source type is required.',
            }),
        }}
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
              isDisabled={isDisabled || isEditMode}
              isInvalid={!!error}
              data-test-subj="externalSourceTypeInput"
              placeholder={i18n.translate(
                'xpack.alertingV2.externalSources.form.type.placeholder',
                {
                  defaultMessage: 'Search sources',
                }
              )}
              singleSelection={{ asPlainText: true }}
              options={typeOptions}
              selectedOptions={typeOptions.filter((option) => option.value === value)}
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
          <KindSelect
            value={value}
            onChange={onChange}
            disabled={isDisabled || isEditMode}
            data-test-subj="externalSourceKindInput"
          />
        )}
      />
      <Controller
        name="name"
        control={control}
        rules={{
          // Measured trimmed, because the request payloads send the trimmed name.
          validate: (name) => {
            const nameLength = name.trim().length;
            if (nameLength === 0) {
              return i18n.translate('xpack.alertingV2.externalSources.form.name.required', {
                defaultMessage: 'Name is required.',
              });
            }
            if (nameLength > MAX_NAME_LENGTH) {
              return i18n.translate('xpack.alertingV2.externalSources.form.name.tooLong', {
                defaultMessage: 'Name must be {max} characters or fewer.',
                values: { max: MAX_NAME_LENGTH },
              });
            }
            return true;
          },
        }}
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
        rules={{
          // Measured trimmed, because the request payloads send the trimmed description.
          validate: (description) =>
            description.trim().length <= MAX_DESCRIPTION_LENGTH ||
            i18n.translate('xpack.alertingV2.externalSources.form.description.tooLong', {
              defaultMessage: 'Description must be {max} characters or fewer.',
              values: { max: MAX_DESCRIPTION_LENGTH },
            }),
        }}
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
      <Controller
        name="tags"
        control={control}
        rules={{ validate: validateTags }}
        render={({ field: { value, onChange, onBlur }, fieldState: { error } }) => (
          <EuiFormRow
            label={i18n.translate('xpack.alertingV2.externalSources.form.tags', {
              defaultMessage: 'Tags',
            })}
            labelAppend={optionalLabel}
            fullWidth
            isInvalid={!!error}
            error={error?.message}
          >
            <EuiComboBox
              fullWidth
              noSuggestions
              isClearable
              isDisabled={isDisabled}
              isInvalid={!!error}
              data-test-subj="externalSourceTagsInput"
              aria-label={i18n.translate('xpack.alertingV2.externalSources.form.tags', {
                defaultMessage: 'Tags',
              })}
              placeholder={i18n.translate(
                'xpack.alertingV2.externalSources.form.tags.placeholder',
                { defaultMessage: 'Add tags to organize and filter sources' }
              )}
              selectedOptions={value.map((tag) => ({ label: tag }))}
              onChange={(options) => onChange(options.map(({ label }) => label))}
              onCreateOption={(searchValue) => {
                const trimmed = searchValue.trim();
                if (trimmed.length > 0 && !value.includes(trimmed)) {
                  onChange([...value, trimmed]);
                }
              }}
              onBlur={onBlur}
            />
          </EuiFormRow>
        )}
      />
      {kind === 'alert' && (
        <Controller
          name="routingTags"
          control={control}
          rules={{ validate: validateTags }}
          render={({ field: { value, onChange, onBlur }, fieldState: { error } }) => (
            <RoutingTagsInput
              http={http}
              value={value}
              onChange={onChange}
              onBlur={onBlur}
              error={error?.message}
              isDisabled={isDisabled}
              data-test-subj="externalSourceRoutingTagsInput"
            />
          )}
        />
      )}
    </>
  );
};

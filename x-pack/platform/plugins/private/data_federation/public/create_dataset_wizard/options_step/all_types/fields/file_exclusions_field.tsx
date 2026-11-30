/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonGroup, EuiCode, EuiFormRow } from '@elastic/eui';
import type { Control } from 'react-hook-form';
import { useController } from 'react-hook-form';
import { FormattedMessage } from '@kbn/i18n-react';

import { createDatasetWizardStrings } from '../../../create_dataset_wizard_i18n';
import {
  DEFAULT_FILE_EXCLUSIONS,
  type CreateDatasetFormValues,
  type FileExclusionsMode,
} from '../../../create_dataset_form_state';
import { FormRowLabelWithInfo } from '../../../components/form_row_label_with_info';
import { FileExclusionsSelect } from './file_exclusions_select';

const DEFAULT_FILE_EXCLUSIONS_DISPLAY = `[${DEFAULT_FILE_EXCLUSIONS.map(
  (pattern) => `"${pattern}"`
).join(', ')}]`;

const MODE_OPTIONS: ReadonlyArray<{ id: FileExclusionsMode; label: string }> = [
  { id: 'default', label: createDatasetWizardStrings.settingsFileExclusionsDefaultModeLabel },
  { id: 'custom', label: createDatasetWizardStrings.settingsFileExclusionsCustomModeLabel },
];

const toFileExclusionsMode = (id: string): FileExclusionsMode | undefined =>
  MODE_OPTIONS.find((option) => option.id === id)?.id;

/** Chooses between Elasticsearch's default file exclusions and a custom list, which may be empty. */
export function FileExclusionsField({ control }: { control: Control<CreateDatasetFormValues> }) {
  const { field: modeField } = useController({ name: 'settings.file_exclusions_mode', control });
  const { field: listField } = useController({ name: 'settings.file_exclusions', control });
  const isCustom = modeField.value === 'custom';

  const onModeChange = (id: string) => {
    const mode = toFileExclusionsMode(id);
    if (!mode) return;
    // Start a custom list from the defaults it replaces, so they can be edited rather than retyped.
    if (mode === 'custom' && listField.value.length === 0) {
      listField.onChange([...DEFAULT_FILE_EXCLUSIONS]);
    }
    modeField.onChange(mode);
  };

  return (
    <>
      <EuiFormRow
        label={
          <FormRowLabelWithInfo
            label={createDatasetWizardStrings.settingsFileExclusionsLabel}
            infoText={createDatasetWizardStrings.settingsFileExclusionsDescription}
          />
        }
        helpText={
          isCustom ? undefined : (
            <FormattedMessage
              id="xpack.dataFederation.createDatasetForm.settingsFileExclusionsHelpText"
              defaultMessage="{defaultValue} by default"
              values={{ defaultValue: <EuiCode>{DEFAULT_FILE_EXCLUSIONS_DISPLAY}</EuiCode> }}
            />
          )
        }
        fullWidth
      >
        <EuiButtonGroup
          legend={createDatasetWizardStrings.settingsFileExclusionsLabel}
          options={[...MODE_OPTIONS]}
          idSelected={modeField.value}
          onChange={onModeChange}
          buttonSize="compressed"
          data-test-subj="createDatasetSettingsFileExclusionsMode"
        />
      </EuiFormRow>
      {isCustom ? (
        <EuiFormRow
          label={createDatasetWizardStrings.settingsFileExclusionsPatternsLabel}
          helpText={createDatasetWizardStrings.settingsFileExclusionsCustomHelpText}
          fullWidth
        >
          <FileExclusionsSelect control={control} />
        </EuiFormRow>
      ) : null}
    </>
  );
}

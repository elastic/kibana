/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiComboBox } from '@elastic/eui';
import type { Control } from 'react-hook-form';
import { useController } from 'react-hook-form';

import { createDatasetWizardStrings } from '../../../create_dataset_wizard_i18n';
import {
  DEFAULT_FILE_EXCLUSIONS,
  type CreateDatasetFormValues,
} from '../../../create_dataset_form_state';

interface FileExclusionsSelectProps {
  control: Control<CreateDatasetFormValues>;
  /** Shows the default patterns, which apply instead of the entered list, as inactive. */
  isDisabled?: boolean;
  /** Set by the enclosing `EuiFormRow` so its label and help text describe the input. */
  id?: string;
  'aria-describedby'?: string;
}

export function FileExclusionsSelect({
  control,
  isDisabled = false,
  id,
  'aria-describedby': ariaDescribedBy,
}: FileExclusionsSelectProps) {
  const { field: fileExclusionsField } = useController({
    name: 'settings.file_exclusions',
    control,
  });
  const patterns = isDisabled ? DEFAULT_FILE_EXCLUSIONS : fileExclusionsField.value;

  return (
    <EuiComboBox
      noSuggestions
      delimiter=","
      isDisabled={isDisabled}
      selectedOptions={patterns.map((label) => ({ label }))}
      onCreateOption={(searchValue) => {
        const trimmed = searchValue.trim();
        if (!trimmed || fileExclusionsField.value.includes(trimmed)) {
          return false;
        }
        fileExclusionsField.onChange([...fileExclusionsField.value, trimmed]);
      }}
      onChange={(options) => {
        fileExclusionsField.onChange(options.map((option) => option.label));
      }}
      onBlur={fileExclusionsField.onBlur}
      data-test-subj="createDatasetSettingsFileExclusions"
      fullWidth
      id={id}
      aria-label={createDatasetWizardStrings.settingsFileExclusionsPatternsLabel}
      aria-describedby={ariaDescribedBy}
    />
  );
}

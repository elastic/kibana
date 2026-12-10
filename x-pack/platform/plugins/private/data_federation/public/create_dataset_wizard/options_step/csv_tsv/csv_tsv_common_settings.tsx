/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiCode, EuiFormRow } from '@elastic/eui';
import type { Control } from 'react-hook-form';
import { useController, useWatch } from 'react-hook-form';
import { FormattedMessage } from '@kbn/i18n-react';

import { createDatasetWizardStrings } from '../../create_dataset_wizard_i18n';
import {
  encodeEscapeCharacterToFormValue,
  getCsvTsvFormatDefaults,
  validateDelimiter,
  validateDistinctCsvCharacter,
  type CreateDatasetFormValues,
  type DatasetFormatFormValue,
} from '../../create_dataset_form_state';
import { DelimiterSelect } from './fields/delimiter_select';
import { getCsvTsvFieldDefinitions } from './csv_tsv_field_definitions';
import { FieldDefinitions } from './fields/field_definitions';
import { FormRowLabelWithInfo } from '../../components/form_row_label_with_info';

export function CsvTsvCommonSettings({ control }: { control: Control<CreateDatasetFormValues> }) {
  const format: DatasetFormatFormValue = useWatch({ control, name: 'settings.format' });
  const { delimiter: defaultDelimiter } = getCsvTsvFormatDefaults(format);
  const fieldDefinitions = getCsvTsvFieldDefinitions(format).filter(
    ({ fieldSet }) => fieldSet === 'common'
  );
  const { field: delimiterField, fieldState: delimiterState } = useController({
    name: 'settings.delimiter',
    control,
    rules: {
      validate: { format: validateDelimiter, distinct: validateDistinctCsvCharacter('delimiter') },
      deps: ['settings.quote', 'settings.escape'],
    },
  });
  return (
    <div data-test-subj="createDatasetCsvTsvCommonSettings">
      <EuiFormRow
        label={
          <FormRowLabelWithInfo
            label={createDatasetWizardStrings.settingsDelimiterLabel}
            infoText={createDatasetWizardStrings.settingsDelimiterDescription}
          />
        }
        helpText={
          <FormattedMessage
            id="xpack.dataFederation.createDatasetForm.settingsDelimiterHelp"
            defaultMessage="{defaultValue} by default"
            values={{
              defaultValue: <EuiCode>{encodeEscapeCharacterToFormValue(defaultDelimiter)}</EuiCode>,
            }}
          />
        }
        fullWidth
        isInvalid={Boolean(delimiterState.error)}
        error={delimiterState.error?.message}
      >
        <DelimiterSelect
          value={delimiterField.value}
          onChange={(next) => delimiterField.onChange(next)}
          onBlur={delimiterField.onBlur}
          defaultValue={defaultDelimiter}
        />
      </EuiFormRow>
      <FieldDefinitions definitions={fieldDefinitions} />
    </div>
  );
}

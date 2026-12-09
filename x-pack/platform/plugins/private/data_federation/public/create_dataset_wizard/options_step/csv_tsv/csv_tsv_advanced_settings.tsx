/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { FormattedMessage } from '@kbn/i18n-react';
import { EuiCode, EuiFieldText, EuiFormRow } from '@elastic/eui';
import type { Control } from 'react-hook-form';
import { useController, useWatch } from 'react-hook-form';

import { CSV_CHARACTER_NONE } from '../../../../common';
import { createDatasetWizardStrings } from '../../create_dataset_wizard_i18n';
import {
  validateDistinctCsvCharacter,
  validateQuoteCharacter,
  type CreateDatasetFormValues,
  type DatasetFormatFormValue,
} from '../../create_dataset_form_state';
import { FormRowLabelWithInfo } from '../../components/form_row_label_with_info';
import {
  COLUMN_PREFIX_FIELD_ID,
  ESCAPE_FIELD_ID,
  getCsvTsvFieldDefinition,
  TRIM_SPACES_FIELD_ID,
} from './csv_tsv_field_definitions';
import { FieldDefinitions } from './fields/field_definitions';

const ADVANCED_FIELD_IDS = [ESCAPE_FIELD_ID, COLUMN_PREFIX_FIELD_ID, TRIM_SPACES_FIELD_ID] as const;

export function CsvTsvAdvancedSettings({ control }: { control: Control<CreateDatasetFormValues> }) {
  const format: DatasetFormatFormValue = useWatch({ control, name: 'settings.format' });
  const advancedFieldDefinitions = ADVANCED_FIELD_IDS.map((id) =>
    getCsvTsvFieldDefinition(format, id)
  );
  const { field: quoteField, fieldState: quoteState } = useController({
    name: 'settings.quote',
    control,
    rules: {
      validate: { format: validateQuoteCharacter, distinct: validateDistinctCsvCharacter('quote') },
      deps: ['settings.delimiter', 'settings.escape'],
    },
  });
  return (
    <div data-test-subj="createDatasetCsvTsvAdvancedSettings">
      <EuiFormRow
        label={
          <FormRowLabelWithInfo
            label={createDatasetWizardStrings.settingsQuoteLabel}
            infoText={
              <FormattedMessage
                id="xpack.dataFederation.createDatasetWizard.additionalSettings.quoteCharacter.descriptionTextWithNone"
                defaultMessage="Character that surrounds field values. Enter {none} to turn off quoting. Overrides {quoteMode} in {commonSettings}."
                values={{
                  none: `'${CSV_CHARACTER_NONE}'`,
                  quoteMode: <strong>{createDatasetWizardStrings.settingsModeLabel}</strong>,
                  commonSettings: (
                    <strong>{createDatasetWizardStrings.commonSettingsReference}</strong>
                  ),
                }}
              />
            }
          />
        }
        helpText={
          format === 'tsv' ? (
            <FormattedMessage
              id="xpack.dataFederation.createDatasetForm.settingsQuoteTsvHelpText"
              defaultMessage="{empty} by default"
              values={{ empty: <EuiCode>empty</EuiCode> }}
            />
          ) : (
            <FormattedMessage
              id="xpack.dataFederation.createDatasetForm.settingsQuoteHelpText"
              defaultMessage="{quote} by default"
              values={{ quote: <EuiCode>&quot;</EuiCode> }}
            />
          )
        }
        fullWidth
        isInvalid={Boolean(quoteState.error)}
        error={quoteState.error?.message}
      >
        <EuiFieldText
          data-test-subj="createDatasetSettingsQuote"
          fullWidth
          placeholder={createDatasetWizardStrings.settingsQuotePlaceholder}
          maxLength={CSV_CHARACTER_NONE.length}
          isInvalid={Boolean(quoteState.error)}
          value={quoteField.value}
          onChange={(e) => quoteField.onChange(e.target.value)}
          name={quoteField.name}
          inputRef={quoteField.ref}
        />
      </EuiFormRow>
      <FieldDefinitions definitions={advancedFieldDefinitions} />
    </div>
  );
}

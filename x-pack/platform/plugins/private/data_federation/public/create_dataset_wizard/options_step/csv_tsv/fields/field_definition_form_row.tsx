/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactElement } from 'react';
import React from 'react';
import { EuiCode, EuiFormRow } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';

import { FormRowLabelWithInfo } from '../../../components/form_row_label_with_info';
import { createDatasetWizardStrings } from '../../../create_dataset_wizard_i18n';
import { encodeEscapeCharacterToFormValue } from '../../../create_dataset_form_state';
import type { DatasetField } from '../../dataset_field';

/** Form row with the label, info tip, and default value help text of a field definition. */
export function FieldDefinitionFormRow({
  definition,
  defaultValue,
  error,
  children,
}: {
  definition: DatasetField;
  /** Omitting it omits the help text, which describes the default. */
  defaultValue?: string;
  error?: string;
  children: ReactElement;
}) {
  return (
    <EuiFormRow
      label={
        <FormRowLabelWithInfo label={definition.getLabel()} infoText={definition.getInfoText()} />
      }
      helpText={
        defaultValue === undefined || definition.helpText === undefined ? undefined : (
          <FormattedMessage
            id={definition.getMessageId('helpText')}
            defaultMessage={definition.helpText}
            values={{
              defaultValue: (
                <EuiCode>
                  {defaultValue === ''
                    ? createDatasetWizardStrings.emptyDefaultValueLabel
                    : encodeEscapeCharacterToFormValue(defaultValue)}
                </EuiCode>
              ),
            }}
          />
        )
      }
      fullWidth
      isInvalid={Boolean(error)}
      error={error}
    >
      {children}
    </EuiFormRow>
  );
}

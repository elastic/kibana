/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiButtonEmpty,
  EuiFormRow,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiSelect,
  EuiText,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';
import { validateDreamingInterval } from '../../../../common/validation';
import { INTERVAL_CHOICES } from './settings/run_settings_labels';

interface ChangeScheduleModalProps {
  name: string;
  /** How often it runs now, such as `24h`. */
  interval: string;
  /** Changing a managed automation makes the budget Custom. */
  isBudgetControlled: boolean;
  isSaving: boolean;
  onCancel: () => void;
  onApply: (interval: string) => void;
}

/** Changes how often one automation runs. */
export const ChangeScheduleModal = ({
  name,
  interval,
  isBudgetControlled,
  isSaving,
  onCancel,
  onApply,
}: ChangeScheduleModalProps) => {
  const titleId = useGeneratedHtmlId();
  const [value, setValue] = useState(interval);
  const options = [...(INTERVAL_CHOICES.includes(interval) ? [] : [interval]), ...INTERVAL_CHOICES];
  const error = validateDreamingInterval(value);

  return (
    <EuiModal
      aria-labelledby={titleId}
      onClose={onCancel}
      maxWidth={420}
      data-test-subj="contextChangeScheduleModal"
    >
      <EuiModalHeader>
        <EuiModalHeaderTitle id={titleId}>
          {i18n.translate('xpack.contextEngine.aiIndexDetail.automations.changeSchedule.title', {
            defaultMessage: 'Change schedule of {name}',
            values: { name },
          })}
        </EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <EuiFormRow
          label={i18n.translate(
            'xpack.contextEngine.aiIndexDetail.automations.changeSchedule.label',
            { defaultMessage: 'Runs every' }
          )}
          isInvalid={error !== undefined}
          error={error}
        >
          <EuiSelect
            isInvalid={error !== undefined}
            options={options.map((option) => ({ value: option, text: option }))}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            data-test-subj="contextChangeScheduleSelect"
          />
        </EuiFormRow>
        {isBudgetControlled && (
          <EuiText size="xs" color="subdued" data-test-subj="contextChangeScheduleBudgetNote">
            <p>
              {i18n.translate(
                'xpack.contextEngine.aiIndexDetail.automations.changeSchedule.budgetNote',
                { defaultMessage: 'The budget becomes Custom.' }
              )}
            </p>
          </EuiText>
        )}
      </EuiModalBody>
      <EuiModalFooter>
        <EuiButtonEmpty onClick={onCancel} isDisabled={isSaving}>
          {i18n.translate('xpack.contextEngine.aiIndexDetail.automations.changeSchedule.cancel', {
            defaultMessage: 'Cancel',
          })}
        </EuiButtonEmpty>
        <EuiButton
          fill
          onClick={() => onApply(value)}
          isLoading={isSaving}
          isDisabled={error !== undefined || value === interval}
          data-test-subj="contextChangeScheduleApply"
        >
          {i18n.translate('xpack.contextEngine.aiIndexDetail.automations.changeSchedule.apply', {
            defaultMessage: 'Apply',
          })}
        </EuiButton>
      </EuiModalFooter>
    </EuiModal>
  );
};

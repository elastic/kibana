/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlyoutResizable,
  EuiFlyoutHeader,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { AutomationFormBody } from '../../../components/entities/automation/form/automation_form_body';
import { toAutomationFormValues } from '../../../components/entities/automation/form/automation_form_values';
import { canSaveAutomation } from '../../../components/entities/automation/form/validation';
import { toAutomationUpdateBody } from '../../../components/entities/automation/form/to_automation_request';
import { useUpdateAutomation, type Automation } from '../../../data/automations/use_automations';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';

export const EditDetectionAutomation = ({
  automation,
  onClose,
  onSaved,
}: {
  automation: Automation;
  onClose: () => void;
  onSaved: () => void;
}) => {
  const [values, setValues] = useState(() => toAutomationFormValues(automation));
  const update = useUpdateAutomation();
  const titleId = useGeneratedHtmlId();
  return (
    <EuiFlyoutResizable
      aria-labelledby={titleId}
      size={780}
      minWidth={420}
      maxWidth={960}
      onClose={onClose}
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="s">
          <h2 id={titleId}>
            {i18n.translate('xpack.nightshift.detectionSetup.editAutomation', {
              defaultMessage: 'Edit automation',
            })}
          </h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <AutomationFormBody
          detectionSetup
          values={values}
          tagSuggestions={[]}
          isNameInvalid={!values.name.trim()}
          onChange={(changes) => setValues((current) => ({ ...current, ...changes }))}
        />
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="flexEnd">
          <EuiButtonEmpty
            data-test-subj="nightshiftEditDetectionAutomationCancelButton"
            onClick={onClose}
            {...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.CANCEL_AUTOMATION_EDIT,
              element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
            })}
          >
            {i18n.translate('xpack.nightshift.detectionSetup.cancel', { defaultMessage: 'Cancel' })}
          </EuiButtonEmpty>
          <EuiButton
            data-test-subj="nightshiftEditDetectionAutomationSaveButton"
            fill
            isLoading={update.isLoading}
            isDisabled={!values.name.trim() || !canSaveAutomation(values)}
            onClick={() => {
              if (values.trigger?.kind !== 'significant_event') return;
              update.mutate(
                {
                  id: automation.id,
                  body: toAutomationUpdateBody({ ...values, trigger: values.trigger }, automation),
                },
                { onSuccess: onSaved }
              );
            }}
            {...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.SAVE_AUTOMATION,
              element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
            })}
          >
            {i18n.translate('xpack.nightshift.detectionSetup.save', { defaultMessage: 'Save' })}
          </EuiButton>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyoutResizable>
  );
};

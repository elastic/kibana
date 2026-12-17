/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiConfirmModal,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiFlyoutResizable,
  EuiTitle,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../../common/ebt_constants';
import type { CreateAutomationBody } from '../../../../data/automations/use_automations';
import { useRuleCatalog } from '../../../../data/rules/use_rule_catalog';
import {
  createAutomationFormValues,
  toAutomationFormValues,
  type AutomationFormValues,
} from '../form/automation_form_values';
import { AutomationFormBody } from '../form/automation_form_body';
import { AutomationFlyoutFooter } from './automation_flyout_footer';
import { toAutomationRequestBody } from '../form/to_automation_request';
import {
  canSaveAutomation,
  getInstructionsError,
  getSaveBlocker,
  isTriggerValid,
} from '../form/validation';

const labels = {
  untitled: i18n.translate('xpack.nightshift.automations.flyout.untitled', {
    defaultMessage: 'Untitled automation',
  }),
  createTitle: i18n.translate('xpack.nightshift.automations.flyout.createTitle', {
    defaultMessage: 'Create automation',
  }),
  name: i18n.translate('xpack.nightshift.automations.flyout.nameLabel', {
    defaultMessage: 'Name',
  }),
  namePlaceholder: i18n.translate('xpack.nightshift.automations.flyout.namePlaceholder', {
    defaultMessage: 'Name this automation',
  }),
  description: i18n.translate('xpack.nightshift.automations.descriptionLabel', {
    defaultMessage: 'Description',
  }),
  optional: i18n.translate('xpack.nightshift.automations.flyout.optional', {
    defaultMessage: 'Optional',
  }),
  descriptionPlaceholder: i18n.translate('xpack.nightshift.automations.descriptionPlaceholder', {
    defaultMessage: 'What does this automation do?',
  }),
  discardTitle: i18n.translate('xpack.nightshift.automations.flyout.discardTitle', {
    defaultMessage: 'Discard this automation?',
  }),
  keepEditing: i18n.translate('xpack.nightshift.automations.flyout.keepEditing', {
    defaultMessage: 'Keep editing',
  }),
  discard: i18n.translate('xpack.nightshift.automations.flyout.discard', {
    defaultMessage: 'Discard',
  }),
};

const getDiscardBody = (name: string) =>
  i18n.translate('xpack.nightshift.automations.flyout.discardBody', {
    defaultMessage: '{name} has not been saved. If you leave now, this draft will be discarded.',
    values: { name },
  });

export const CreateAutomationFlyout = ({
  onClose,
  onSave,
  initialConfiguration,
  detectionSetup = false,
  isSaving = false,
  tagSuggestions = [],
}: {
  onClose: () => void;
  onSave: (configuration: CreateAutomationBody) => void;
  initialConfiguration?: CreateAutomationBody;
  detectionSetup?: boolean;
  isSaving?: boolean;
  tagSuggestions?: string[];
}): React.ReactElement => {
  const [initialValues] = useState(() =>
    initialConfiguration
      ? toAutomationFormValues(initialConfiguration)
      : createAutomationFormValues()
  );
  const [values, setValues] = useState(initialValues);
  const [isNameInvalid, setIsNameInvalid] = useState(false);
  const [showValidationErrors, setShowValidationErrors] = useState(false);
  const [isDiscardOpen, setIsDiscardOpen] = useState(false);
  const titleId = useGeneratedHtmlId();
  const { euiTheme } = useEuiTheme();
  const { data: catalog, isComplete } = useRuleCatalog(!detectionSetup);
  const completeCatalog = isComplete ? catalog : undefined;
  const update = (changes: Partial<AutomationFormValues>) =>
    setValues((current) => ({ ...current, ...changes }));
  const isDirty = JSON.stringify(values) !== JSON.stringify(initialValues);
  const saveBlocker = getSaveBlocker(values, completeCatalog);
  const canSave = isDirty && canSaveAutomation(values, completeCatalog);

  const discardTitle = detectionSetup
    ? i18n.translate('xpack.nightshift.detectionSetup.discardChangesTitle', {
        defaultMessage: 'Discard changes?',
      })
    : labels.discardTitle;
  const element = detectionSetup
    ? NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP
    : NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_CREATE_FLYOUT;
  const requestClose = () => {
    if (isSaving) return;
    if (isDirty) setIsDiscardOpen(true);
    else onClose();
  };

  const save = (isEnabled: boolean) => {
    const { trigger } = values;
    if (!isTriggerValid(trigger) || saveBlocker) return;
    setShowValidationErrors(true);
    const isNameMissing = !values.name.trim();
    setIsNameInvalid(isNameMissing);
    if (isNameMissing || getInstructionsError(values.instructions, trigger)) return;
    onSave(toAutomationRequestBody({ ...values, isEnabled, trigger }));
  };

  return (
    <EuiFlyoutResizable
      onClose={requestClose}
      size={780}
      minWidth={420}
      maxWidth={960}
      paddingSize="m"
      aria-labelledby={titleId}
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="s" css={{ paddingBlock: euiTheme.size.s }}>
          <h2 id={titleId}>
            {detectionSetup
              ? i18n.translate('xpack.nightshift.detectionSetup.editAutomation', {
                  defaultMessage: 'Edit automation',
                })
              : labels.createTitle}
          </h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <AutomationFormBody
          detectionSetup={detectionSetup}
          values={values}
          tagSuggestions={tagSuggestions}
          isNameInvalid={isNameInvalid}
          showValidationErrors={showValidationErrors}
          onChange={(changes) => {
            update(changes);
            if ('name' in changes) setIsNameInvalid(false);
            if ('trigger' in changes && changes.trigger?.kind !== values.trigger?.kind) {
              setShowValidationErrors(false);
            }
          }}
        />
      </EuiFlyoutBody>
      <AutomationFlyoutFooter
        canSave={canSave}
        isSaving={isSaving}
        configurationOnly={detectionSetup}
        saveBlocker={saveBlocker}
        onSave={save}
      />
      {isDiscardOpen && (
        <EuiConfirmModal
          aria-label={discardTitle}
          title={discardTitle}
          onCancel={() => setIsDiscardOpen(false)}
          onConfirm={onClose}
          cancelButtonText={labels.keepEditing}
          confirmButtonText={labels.discard}
          buttonColor="danger"
          data-test-subj="automationDiscardModal"
          cancelButtonProps={getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.KEEP_EDITING_AUTOMATION_DRAFT,
            element,
          })}
          confirmButtonProps={getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.DISCARD_AUTOMATION_DRAFT,
            element,
          })}
        >
          <p>
            {detectionSetup
              ? i18n.translate('xpack.nightshift.detectionSetup.discardChangesBody', {
                  defaultMessage: 'Your previous settings will stay in setup.',
                })
              : getDiscardBody(values.name || labels.untitled)}
          </p>
        </EuiConfirmModal>
      )}
    </EuiFlyoutResizable>
  );
};

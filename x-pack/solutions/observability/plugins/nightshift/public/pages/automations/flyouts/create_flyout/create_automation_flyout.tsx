/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiConfirmModal,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiFlyoutResizable,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../../common/ebt_constants';
import { useCreateAutomation } from '../../../../data/automations/use_automations';
import {
  formatChannelValue,
  useAllRelayAppBindings,
} from '../../../../data/relay_apps/use_relay_app_bindings';
import { useRuleCatalog } from '../../../../data/rules/use_rule_catalog';
import { AutomationRequirements } from '../../connections/automation_requirements';
import type { AutomationRequirement } from '../../connections/types';
import { getFormRequirements } from '../form/form_requirements';
import { getFormSummary } from '../form/form_summary';
import {
  createAutomationFormValues,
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
  startFromScratch: i18n.translate('xpack.nightshift.automations.flyout.startFromScratch', {
    defaultMessage: 'Start from scratch',
  }),
  fromTemplate: (title: string) =>
    i18n.translate('xpack.nightshift.automations.flyout.startFromTemplate', {
      defaultMessage: 'Start from template: {title}',
      values: { title },
    }),
};

const getDiscardBody = (name: string) =>
  i18n.translate('xpack.nightshift.automations.flyout.discardBody', {
    defaultMessage: '{name} has not been saved. If you leave now, this draft will be discarded.',
    values: { name },
  });

const FlyoutSummary = ({ values }: { values: AutomationFormValues }) => {
  const { euiTheme } = useEuiTheme();
  const { bindings } = useAllRelayAppBindings();
  const summary = getFormSummary(values, (value) => formatChannelValue(value, bindings));
  if (!summary) return null;
  return (
    <div
      css={{
        flexShrink: 0,
        padding: `${euiTheme.size.s} ${euiTheme.size.m}`,
        backgroundColor: euiTheme.colors.backgroundBaseSubdued,
        borderBlockStart: euiTheme.border.thin,
      }}
    >
      <EuiText size="xs" color="subdued" data-test-subj="automationSummary">
        {summary}
      </EuiText>
    </div>
  );
};

export const CreateAutomationFlyout = ({
  onClose,
  onCreated,
  tagSuggestions = [],
  initialValues: templateValues,
  template,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
  tagSuggestions?: string[];
  initialValues?: AutomationFormValues;
  template?: { title: string; requirements: readonly AutomationRequirement[] };
}): React.ReactElement => {
  const [activeTemplate, setActiveTemplate] = useState(template);
  const [initialValues, setInitialValues] = useState(
    () => templateValues ?? createAutomationFormValues()
  );
  const [values, setValues] = useState(initialValues);
  const [isNameInvalid, setIsNameInvalid] = useState(false);
  const [showValidationErrors, setShowValidationErrors] = useState(false);
  const [isDiscardOpen, setIsDiscardOpen] = useState(false);
  const titleId = useGeneratedHtmlId();
  const { euiTheme } = useEuiTheme();
  const createAutomation = useCreateAutomation();
  const { data: catalog, isComplete } = useRuleCatalog();
  const completeCatalog = isComplete ? catalog : undefined;
  const update = (changes: Partial<AutomationFormValues>) =>
    setValues((current) => ({ ...current, ...changes }));
  const isDirty = JSON.stringify(values) !== JSON.stringify(initialValues);
  const saveBlocker = getSaveBlocker(values, completeCatalog);
  const canSave =
    (isDirty || Boolean(activeTemplate)) && canSaveAutomation(values, completeCatalog);
  const requirements = [
    ...new Set([...(activeTemplate?.requirements ?? []), ...getFormRequirements(values)]),
  ];

  const startFromScratch = () => {
    const blank = createAutomationFormValues();
    setActiveTemplate(undefined);
    setInitialValues(blank);
    setValues(blank);
    setIsNameInvalid(false);
    setShowValidationErrors(false);
  };

  const requestClose = () => (isDirty ? setIsDiscardOpen(true) : onClose());

  const save = (isEnabled: boolean) => {
    const { trigger } = values;
    if (!isTriggerValid(trigger) || saveBlocker) return;
    setShowValidationErrors(true);
    const isNameMissing = !values.name.trim();
    setIsNameInvalid(isNameMissing);
    if (isNameMissing || getInstructionsError(values.instructions, trigger)) return;
    createAutomation.mutate(toAutomationRequestBody({ ...values, isEnabled, trigger }), {
      onSuccess: ({ id }) => onCreated(id),
    });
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
          <h2 id={titleId}>{labels.createTitle}</h2>
        </EuiTitle>
        {activeTemplate && (
          <EuiFlexGroup
            alignItems="center"
            gutterSize="s"
            responsive={false}
            wrap
            data-test-subj="automationTemplateSubtitle"
          >
            <EuiFlexItem grow={false}>
              <EuiBadge color="hollow" iconType="document">
                {labels.fromTemplate(activeTemplate.title)}
              </EuiBadge>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                flush="left"
                onClick={startFromScratch}
                data-test-subj="automationStartFromScratch"
                {...getEbtProps({
                  action: NIGHTSHIFT_EBT_ACTIONS.CREATE_AUTOMATION,
                  element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_CREATE_FLYOUT,
                  detail: 'startFromScratch',
                })}
              >
                {labels.startFromScratch}
              </EuiButtonEmpty>
            </EuiFlexItem>
          </EuiFlexGroup>
        )}
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {requirements.length > 0 && (
          <>
            <AutomationRequirements requirements={requirements} />
            <EuiSpacer size="m" />
          </>
        )}
        <AutomationFormBody
          grouped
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
      <FlyoutSummary values={values} />
      <AutomationFlyoutFooter
        canSave={canSave}
        isSaving={createAutomation.isLoading}
        saveBlocker={saveBlocker}
        onSave={save}
      />
      {isDiscardOpen && (
        <EuiConfirmModal
          aria-label={labels.discardTitle}
          title={labels.discardTitle}
          onCancel={() => setIsDiscardOpen(false)}
          onConfirm={onClose}
          cancelButtonText={labels.keepEditing}
          confirmButtonText={labels.discard}
          buttonColor="danger"
          data-test-subj="automationDiscardModal"
          cancelButtonProps={getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.KEEP_EDITING_AUTOMATION_DRAFT,
            element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_CREATE_FLYOUT,
          })}
          confirmButtonProps={getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.DISCARD_AUTOMATION_DRAFT,
            element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_CREATE_FLYOUT,
          })}
        >
          <p>{getDiscardBody(values.name || labels.untitled)}</p>
        </EuiConfirmModal>
      )}
    </EuiFlyoutResizable>
  );
};

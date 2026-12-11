/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiComboBox,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSelect,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import {
  FUNNEL_MAX_STEPS,
  FUNNEL_MIN_STEPS,
  FUNNEL_STEP_TYPES,
  FUNNEL_STEP_VALUE_MAX_LENGTH,
  type FunnelPage,
  type FunnelStepDef,
  type FunnelStepType,
} from '../../../common/funnel';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, FUNNEL_EBT_ELEMENTS } from '../../ebt_constants';

const STEP_TYPE_LABELS: Record<FunnelStepType, string> = {
  page: i18n.translate('xpack.digitalExperience.funnels.stepType.page', {
    defaultMessage: 'Page viewed',
  }),
  click: i18n.translate('xpack.digitalExperience.funnels.stepType.click', {
    defaultMessage: 'Element clicked',
  }),
  outcome: i18n.translate('xpack.digitalExperience.funnels.stepType.outcome', {
    defaultMessage: 'Request succeeded',
  }),
};

const VALUE_PLACEHOLDERS: Record<FunnelStepType, string> = {
  page: '/checkout/payment',
  click: '#pay-now',
  outcome: 'POST /api/payment',
};

/** An empty step of the type, to be filled in. */
export const emptyStep = (type: FunnelStepType = 'page'): FunnelStepDef => ({ type, value: '' });

/**
 * The ordered steps of a funnel: for each, what the session did (view a page route, click an
 * element by its CSS selector, or make a request that succeeded), and an optional label.
 */
export function FunnelStepsEditor({
  steps,
  pages,
  onChange,
  onApply,
  onReset,
  hasChanges,
}: {
  steps: FunnelStepDef[];
  /** The pages of the application, offered for a page step. */
  pages: FunnelPage[];
  onChange: (steps: FunnelStepDef[]) => void;
  onApply: () => void;
  onReset: () => void;
  /** The steps differ from the funnel shown. */
  hasChanges: boolean;
}) {
  const update = (index: number, step: FunnelStepDef) =>
    onChange(steps.map((current, i) => (i === index ? step : current)));
  const filled = steps.filter(({ value }) => value.trim().length > 0).length;

  return (
    <div data-test-subj="digitalExperienceFunnelSteps">
      {steps.map((step, index) => (
        <EuiFlexGroup
          key={index}
          gutterSize="s"
          alignItems="center"
          responsive={false}
          css={{ marginBottom: 8 }}
        >
          <EuiFlexItem grow={false} css={{ width: 24, textAlign: 'right' }}>
            {index + 1}.
          </EuiFlexItem>
          <EuiFlexItem grow={false} css={{ width: 170 }}>
            <EuiSelect
              compressed
              aria-label={i18n.translate('xpack.digitalExperience.funnels.stepTypeLabel', {
                defaultMessage: 'Type of step {number}',
                values: { number: index + 1 },
              })}
              data-test-subj={`digitalExperienceFunnelStepType-${index}`}
              value={step.type}
              options={FUNNEL_STEP_TYPES.map((type) => ({
                value: type,
                text: STEP_TYPE_LABELS[type],
              }))}
              onChange={(event) =>
                update(index, {
                  ...step,
                  type: FUNNEL_STEP_TYPES.find((type) => type === event.target.value) ?? 'page',
                })
              }
            />
          </EuiFlexItem>
          <EuiFlexItem grow={3}>
            {step.type === 'page' ? (
              <EuiComboBox
                compressed
                singleSelection={{ asPlainText: true }}
                aria-label={i18n.translate('xpack.digitalExperience.funnels.stepPageLabel', {
                  defaultMessage: 'Page of step {number}',
                  values: { number: index + 1 },
                })}
                data-test-subj={`digitalExperienceFunnelStepValue-${index}`}
                placeholder={VALUE_PLACEHOLDERS.page}
                options={pages.map(({ path }) => ({ label: path }))}
                selectedOptions={step.value ? [{ label: step.value }] : []}
                onChange={([option]) => update(index, { ...step, value: option?.label ?? '' })}
                onCreateOption={(value) => update(index, { ...step, value: value.trim() })}
              />
            ) : (
              <EuiFieldText
                compressed
                aria-label={i18n.translate('xpack.digitalExperience.funnels.stepValueLabel', {
                  defaultMessage: 'Value of step {number}',
                  values: { number: index + 1 },
                })}
                data-test-subj={`digitalExperienceFunnelStepValue-${index}`}
                placeholder={VALUE_PLACEHOLDERS[step.type]}
                maxLength={FUNNEL_STEP_VALUE_MAX_LENGTH}
                value={step.value}
                onChange={(event) => update(index, { ...step, value: event.target.value })}
              />
            )}
          </EuiFlexItem>
          <EuiFlexItem grow={2}>
            <EuiFieldText data-test-subj="digitalExperienceFunnelStepsEditorFieldText"
              compressed
              aria-label={i18n.translate('xpack.digitalExperience.funnels.stepLabelLabel', {
                defaultMessage: 'Label of step {number}',
                values: { number: index + 1 },
              })}
              placeholder={i18n.translate('xpack.digitalExperience.funnels.stepLabelPlaceholder', {
                defaultMessage: 'Label (optional)',
              })}
              value={step.label ?? ''}
              onChange={(event) => update(index, { ...step, label: event.target.value })}
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButtonIcon data-test-subj="digitalExperienceFunnelStepsEditorButton"
              iconType="trash"
              color="danger"
              aria-label={i18n.translate('xpack.digitalExperience.funnels.removeStep', {
                defaultMessage: 'Remove step {number}',
                values: { number: index + 1 },
              })}
              isDisabled={steps.length <= 1}
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                element: FUNNEL_EBT_ELEMENTS.REMOVE_STEP,
              })}
              onClick={() => onChange(steps.filter((_, i) => i !== index))}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      ))}
      <EuiFlexGroup gutterSize="s" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="s"
            iconType="plusCircle"
            isDisabled={steps.length >= FUNNEL_MAX_STEPS}
            data-test-subj="digitalExperienceFunnelAddStep"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
              element: FUNNEL_EBT_ELEMENTS.ADD_STEP,
            })}
            onClick={() => onChange([...steps, emptyStep()])}
          >
            {i18n.translate('xpack.digitalExperience.funnels.addStep', {
              defaultMessage: 'Add step',
            })}
          </EuiButtonEmpty>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="s"
            iconType="refresh"
            data-test-subj="digitalExperienceFunnelResetSteps"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
              element: FUNNEL_EBT_ELEMENTS.RESET_STEPS,
            })}
            onClick={onReset}
          >
            {i18n.translate('xpack.digitalExperience.funnels.resetSteps', {
              defaultMessage: 'Reset to default',
            })}
          </EuiButtonEmpty>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButton
            size="s"
            fill
            iconType="play"
            isDisabled={!hasChanges || filled < FUNNEL_MIN_STEPS || filled !== steps.length}
            data-test-subj="digitalExperienceFunnelApply"
            onClick={onApply}
          >
            {i18n.translate('xpack.digitalExperience.funnels.apply', {
              defaultMessage: 'Update funnel',
            })}
          </EuiButton>
        </EuiFlexItem>
      </EuiFlexGroup>
    </div>
  );
}

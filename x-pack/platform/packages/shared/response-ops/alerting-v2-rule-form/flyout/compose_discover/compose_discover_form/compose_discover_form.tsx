/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useRef } from 'react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { useWatch } from 'react-hook-form';
import { EuiHorizontalRule, EuiSpacer, EuiTitle } from '@elastic/eui';
import type {
  ComposeDiscoverState,
  ComposeDiscoverAction,
  CustomRecoveryRenderProps,
  StepDefinition,
  StepRenderProps,
} from '../types';
import { isAlertConditionStepId } from '../types';
import { getStepIds, getBuilderStepIds } from '../use_compose_discover_state';
import type { FormValues, RecoveryStrategy } from '../../../form/types';
import type { RuleFormServices } from '../../../form/contexts/rule_form_context';
import type { RuleBuilderDefinition } from '../rule_builder';
import { BuilderRecoveryStepHost, BuilderStepHost } from '../rule_builder/builder_step_host';
import { ScheduleField } from '../../../form/fields/schedule_field';
import { LookbackWindowField } from '../../../form/fields/lookback_window_field';
import { AlertConditionStep } from './alert_condition_step';
import { OutcomeStep } from './outcome_step';
import { EsqlRecoveryContent } from './esql_recovery_content';
import { DetailsAndArtifactsStep } from './details_and_artifacts_step';
import { LinkedActionPoliciesStep } from './linked_action_policies_step';
import { QueryFieldRules } from './query_field_rules';
import { NoDataFieldRules } from './no_data_field_rules';

interface Props {
  state: ComposeDiscoverState;
  dispatch: React.Dispatch<ComposeDiscoverAction>;
  services: RuleFormServices;
  onRecoveryTypeChange: (strategy: RecoveryStrategy) => void;
  onKindChange: (kind: 'signal' | 'alert') => void;
  isEditing: boolean;
  preserveInitialGrouping: boolean;
  builderType?: string;
  builderDefinition?: RuleBuilderDefinition;
}

const STEP_REGISTRY: Record<StepDefinition['id'], StepDefinition> = {
  alertCondition: {
    id: 'alertCondition',
    title: i18n.translate('xpack.alertingV2.composeDiscover.alertCondition.stepTitle', {
      defaultMessage: 'Condition',
    }),
    render: (props) => (
      <AlertConditionStep
        state={props.state}
        dispatch={props.dispatch}
        services={props.services}
        preserveInitialGrouping={props.preserveInitialGrouping}
        lastGroupingQueryRef={props.lastGroupingQueryRef}
      />
    ),
    fields: ['query'],
    meetsPrecondition: (s) => s.queryCommitted,
  },
  builderCondition: {
    id: 'builderCondition',
    title: i18n.translate('xpack.alertingV2.composeDiscover.step.builderCondition', {
      defaultMessage: 'Condition',
    }),
    render: () => null,
  },
  outcome: {
    id: 'outcome',
    title: i18n.translate('xpack.alertingV2.composeDiscover.outcome.stepTitle', {
      defaultMessage: 'Outcome',
    }),
    render: (props) => (
      <OutcomeStep
        state={props.state}
        dispatch={props.dispatch}
        onRecoveryTypeChange={props.onRecoveryTypeChange}
        onKindChange={props.onKindChange}
        isEditing={props.isEditing}
        renderCustomRecovery={props.renderCustomRecovery}
      />
    ),
    fields: ['recovery', 'noData'],
  },
  details: {
    id: 'details',
    title: i18n.translate('xpack.alertingV2.composeDiscover.details.stepTitle', {
      defaultMessage: 'Details & Artifacts',
    }),
    render: () => <DetailsAndArtifactsStep />,
    fields: ['metadata.name', 'reason.template'],
  },
  notifications: {
    id: 'notifications',
    title: i18n.translate('xpack.alertingV2.composeDiscover.notifications.stepTitle', {
      defaultMessage: 'Actions',
    }),
    render: (props) => (
      <LinkedActionPoliciesStep
        http={props.services.http}
        createActionPolicyDisabledReason={props.services.createActionPolicyDisabledReason}
        CreateActionPolicyFormFlyout={props.services.createActionPolicyFormFlyout}
        getActionPolicyEditHref={props.services.getActionPolicyEditHref}
      />
    ),
    fields: ['metadata.routingTags'],
  },
};

interface ResolvedSteps {
  steps: StepDefinition[];
  renderCustomRecovery?: StepRenderProps['renderCustomRecovery'];
}

export const getSteps = (
  isAlert: boolean,
  builderType?: string,
  definition?: RuleBuilderDefinition
): ResolvedSteps => {
  const ids = builderType ? getBuilderStepIds(isAlert) : getStepIds(isAlert);

  const steps = ids.map((id) => {
    const base = STEP_REGISTRY[id];
    if (id === 'builderCondition' && definition) {
      // Discard any ES|QL registry keys if the stub ever gains them.
      const {
        meetsPrecondition: _meetsPrecondition,
        validate: _validate,
        fields: _fields,
        ...builderBase
      } = base;
      const builderValidate = definition.validate;
      const builderStep: StepDefinition = {
        ...builderBase,
        title: definition.stepTitle,
        render: (props) => (
          <BuilderStepHost
            definition={definition}
            state={props.state}
            dispatch={props.dispatch}
            services={props.services}
          />
        ),
        ...(builderValidate
          ? {
              validate: (_methods, s, _services, bs) => builderValidate(s, bs),
            }
          : {}),
      };
      return builderStep;
    }
    return base;
  });

  /*
   * Pass a component (or registry render function). RecoveryConditionStep mounts
   * it with createElement so hook-using recovery content keeps its own fiber.
   */
  const renderCustomRecovery = definition
    ? (props: CustomRecoveryRenderProps) => (
        <BuilderRecoveryStepHost definition={definition} {...props} />
      )
    : EsqlRecoveryContent;

  return { steps, renderCustomRecovery };
};

export const ComposeDiscoverForm = ({
  state,
  dispatch,
  services,
  onRecoveryTypeChange,
  onKindChange,
  isEditing,
  preserveInitialGrouping,
  builderType,
  builderDefinition,
}: Props) => {
  const isAlert = useWatch<FormValues, 'kind'>({ name: 'kind' }) === 'alert';
  // The condition step remounts on Back, but the user's grouping still belongs to this query.
  const lastGroupingQueryRef = useRef<string | null>(null);
  const { steps, renderCustomRecovery } = useMemo(
    () => getSteps(isAlert, builderType, builderDefinition),
    [isAlert, builderType, builderDefinition]
  );
  const currentStep = steps[state.step];
  const isAlertConditionStep = isAlertConditionStepId(currentStep.id);

  const stepContent = currentStep.render({
    state,
    dispatch,
    services,
    onRecoveryTypeChange,
    onKindChange,
    isEditing,
    preserveInitialGrouping,
    lastGroupingQueryRef,
    renderCustomRecovery,
  });

  return (
    <>
      {/* Keep query rules mounted across steps so trigger(['query']) cannot no-op. */}
      {!builderType && <QueryFieldRules queryCommitted={state.queryCommitted} />}
      <NoDataFieldRules />
      {!isAlertConditionStep ? (
        stepContent
      ) : (
        <>
          {stepContent}
          <EuiHorizontalRule margin="m" />
          <EuiTitle size="xs">
            <h3>
              <FormattedMessage
                id="xpack.alertingV2.composeDiscover.alertCondition.ruleExecutionTitle"
                defaultMessage="Rule execution"
              />
            </h3>
          </EuiTitle>
          <EuiSpacer size="s" />
          <ScheduleField />
          <EuiSpacer size="m" />
          <LookbackWindowField />
        </>
      )}
    </>
  );
};

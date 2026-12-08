/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense, lazy } from 'react';
import { EuiLoadingSpinner } from '@elastic/eui';
import type {
  RuleBuilderDefinition,
  RuleBuilderRecoveryStepProps,
  RuleBuilderStepProps,
} from '@kbn/alerting-v2-rule-form';
import { i18n } from '@kbn/i18n';
import { readAlertRuleInput } from '../../../../common/alert_rule_input_field';
import { DIGITAL_EXPERIENCE_ALERT_BUILDER_TYPE } from '../../../../common/types/alerts';
import type { DigitalExperienceServices } from '../../../types';
import {
  createDefaultBuilderState,
  fromAlertRuleInput,
  isBuilderRecoveryValid,
  toAlertRuleInput,
  type AlertRuleBuilderState,
} from './builder_state';

/**
 * The Digital Experience builder for the Universal Alerting rule form. Only the definition loads
 * with the page; the step, with its form and preview, loads when a user opens it.
 */
export const createAlertRuleBuilder = (
  getServices: () => Promise<DigitalExperienceServices>
): RuleBuilderDefinition<AlertRuleBuilderState> => {
  const loadHosts = () => Promise.all([import('./alert_rule_builder_step_host'), getServices()]);
  const LazyStep = lazy(async () => {
    const [{ AlertRuleBuilderStepHost }, services] = await loadHosts();
    return {
      default: (props: RuleBuilderStepProps<AlertRuleBuilderState>) => (
        <AlertRuleBuilderStepHost {...props} digitalExperienceServices={services} />
      ),
    };
  });
  const LazyRecoveryStep = lazy(async () => {
    const [{ AlertRuleRecoveryStepHost }, services] = await loadHosts();
    return {
      default: (props: RuleBuilderRecoveryStepProps<AlertRuleBuilderState>) => (
        <AlertRuleRecoveryStepHost {...props} digitalExperienceServices={services} />
      ),
    };
  });

  return {
    type: DIGITAL_EXPERIENCE_ALERT_BUILDER_TYPE,
    stepTitle: i18n.translate('xpack.digitalExperience.alerts.ruleBuilder.stepTitle', {
      defaultMessage: 'Digital Experience condition',
    }),
    createOption: {
      title: i18n.translate('xpack.digitalExperience.alerts.ruleBuilder.createTitle', {
        defaultMessage: 'Digital Experience',
      }),
      description: i18n.translate('xpack.digitalExperience.alerts.ruleBuilder.createDescription', {
        defaultMessage:
          'Alert on Core Web Vitals, errors, traffic and mobile crashes of a web or mobile application, with a preview of what breaches now.',
      }),
      iconType: 'logoObservability',
      order: 20,
      flyoutTitle: i18n.translate('xpack.digitalExperience.alerts.ruleBuilder.flyoutTitle', {
        defaultMessage: 'Create Digital Experience alert',
      }),
      dataTestSubj: 'createDigitalExperienceRuleCard',
    },
    createDefaultState: createDefaultBuilderState,
    renderStep: (props) => (
      <Suspense fallback={<EuiLoadingSpinner size="l" />}>
        <LazyStep {...props} />
      </Suspense>
    ),
    renderRecoveryStep: (props) => (
      <Suspense fallback={<EuiLoadingSpinner size="l" />}>
        <LazyRecoveryStep {...props} />
      </Suspense>
    ),
    clearRecovery: ({ recoveryThreshold: _, ...state }) => state,
    validate: (_state, builderState) =>
      builderState
        ? toAlertRuleInput(builderState) !== null && isBuilderRecoveryValid(builderState)
        : false,
    parseState: ({ query, recoveryQuery }) => {
      const input = readAlertRuleInput(query);
      if (!input) {
        return null;
      }
      // Clearing a custom recovery doesn't rewrite the query's settings, so the rule's strategy wins.
      const { recoveryThreshold: _, ...withoutRecovery } = input;
      return fromAlertRuleInput(recoveryQuery ? input : withoutRecovery);
    },
  };
};

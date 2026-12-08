/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { RuleBuilderStepProps } from '@kbn/alerting-v2-rule-form';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { DigitalExperienceServices } from '../../../types';
import { AlertRuleBuilderStep } from './alert_rule_builder_step';
import type { AlertRuleBuilderState } from './builder_state';

export type AlertRuleBuilderStepHostProps = RuleBuilderStepProps<AlertRuleBuilderState> & {
  digitalExperienceServices: DigitalExperienceServices;
};

/** Renders the step with our services, since the Rules page has no Digital Experience context. */
export const AlertRuleBuilderStepHost = ({
  digitalExperienceServices,
  ...props
}: AlertRuleBuilderStepHostProps) => (
  <KibanaContextProvider services={digitalExperienceServices}>
    <AlertRuleBuilderStep {...props} />
  </KibanaContextProvider>
);

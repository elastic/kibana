/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPublicStepDefinition } from '@kbn/workflows-extensions/public';
import {
  recallProposalDecisionsStepCommonDefinition,
  rememberProposalDecisionStepCommonDefinition,
} from '../../common/step_types/proposal_decision_memory';
import { AlertZeroStepIcon } from './alertzero_step_icon';

export const rememberProposalDecisionPublicStepDefinition = createPublicStepDefinition({
  ...rememberProposalDecisionStepCommonDefinition,
  icon: AlertZeroStepIcon,
});

export const recallProposalDecisionsPublicStepDefinition = createPublicStepDefinition({
  ...recallProposalDecisionsStepCommonDefinition,
  icon: AlertZeroStepIcon,
});

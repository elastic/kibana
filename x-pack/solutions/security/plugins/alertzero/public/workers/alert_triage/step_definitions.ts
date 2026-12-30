/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PublicStepDefinition } from '@kbn/workflows-extensions/public';
import {
  triageMatchFpDecisionsPublicStepDefinition,
  triageRevokeFpDecisionPublicStepDefinition,
  triageStoreFpDecisionsPublicStepDefinition,
} from './triage_decision_steps';
import {
  triageGroupFpCandidatesPublicStepDefinition,
  triageHeadroomPublicStepDefinition,
  triageJoinProposalPublicStepDefinition,
  triageLoadAlertsPublicStepDefinition,
  triagePlanSweepPublicStepDefinition,
  triageRetagProposalAlertsPublicStepDefinition,
  triageTagPatternKeysPublicStepDefinition,
} from './alert_triage_steps';

export const alertTriagePublicStepDefinitions: readonly PublicStepDefinition[] = [
  triageStoreFpDecisionsPublicStepDefinition,
  triageMatchFpDecisionsPublicStepDefinition,
  triageRevokeFpDecisionPublicStepDefinition,
  triageHeadroomPublicStepDefinition,
  triagePlanSweepPublicStepDefinition,
  triageLoadAlertsPublicStepDefinition,
  triageTagPatternKeysPublicStepDefinition,
  triageGroupFpCandidatesPublicStepDefinition,
  triageJoinProposalPublicStepDefinition,
  triageRetagProposalAlertsPublicStepDefinition,
];

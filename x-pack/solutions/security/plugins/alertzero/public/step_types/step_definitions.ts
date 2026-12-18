/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PublicStepDefinition } from '@kbn/workflows-extensions/public';
import { createPublicStepDefinition } from '@kbn/workflows-extensions/public';
import {
  recallProposalDecisionsStep,
  rememberProposalDecisionStep,
} from '../../common/step_types/proposal_decision_memory';
import { reportWorkerOutcomePublicStepDefinition } from './report_worker_outcome_step';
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
import { resolveProposalsPublicStepDefinition } from './resolve_proposals_step';
import { summarizeInvestigationPublicStepDefinition } from './summarize_investigation_step';
import { packageReportPublicStepDefinition } from './package_report_step';
import { remoteIndexTargetsPublicStepDefinition } from './remote_index_targets_step';
import { resolveWorkerRunVerdictPublicStepDefinition } from './resolve_worker_run_verdict_step';
import { AlertZeroStepIcon } from './alertzero_step_icon';

/** Every AlertZero workflow step, as the server registers them. */
export const alertZeroStepDefinitions: readonly PublicStepDefinition[] = [
  reportWorkerOutcomePublicStepDefinition,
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
  resolveProposalsPublicStepDefinition,
  summarizeInvestigationPublicStepDefinition,
  packageReportPublicStepDefinition,
  remoteIndexTargetsPublicStepDefinition,
  resolveWorkerRunVerdictPublicStepDefinition,
  createPublicStepDefinition({ ...rememberProposalDecisionStep, icon: AlertZeroStepIcon }),
  createPublicStepDefinition({ ...recallProposalDecisionsStep, icon: AlertZeroStepIcon }),
];

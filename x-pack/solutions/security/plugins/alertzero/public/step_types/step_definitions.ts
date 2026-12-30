/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PublicStepDefinition } from '@kbn/workflows-extensions/public';
import { reportWorkerOutcomePublicStepDefinition } from './report_worker_outcome_step';
import { alertTriagePublicStepDefinitions } from '../workers/alert_triage/step_definitions';
import { resolveProposalsPublicStepDefinition } from './resolve_proposals_step';
import { summarizeInvestigationPublicStepDefinition } from './summarize_investigation_step';
import { continuousThreatHuntPublicStepDefinitions } from '../workers/continuous_threat_hunt/step_definitions';
import { remoteIndexTargetsPublicStepDefinition } from './remote_index_targets_step';
import { checkWorkerDependenciesPublicStepDefinition } from './check_worker_dependencies_step';
import { resolveWorkerRunVerdictPublicStepDefinition } from './resolve_worker_run_verdict_step';

/** Every AlertZero workflow step, as the server registers them. */
export const alertZeroStepDefinitions: readonly PublicStepDefinition[] = [
  reportWorkerOutcomePublicStepDefinition,
  ...alertTriagePublicStepDefinitions,
  resolveProposalsPublicStepDefinition,
  summarizeInvestigationPublicStepDefinition,
  ...continuousThreatHuntPublicStepDefinitions,
  remoteIndexTargetsPublicStepDefinition,
  resolveWorkerRunVerdictPublicStepDefinition,
  checkWorkerDependenciesPublicStepDefinition,
];

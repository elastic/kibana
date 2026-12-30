/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { workflowsExtensionsMock } from '@kbn/workflows-extensions/public/mocks';
import { ReportWorkerOutcomeStepId } from '../../common/step_types';
import { alertTriagePublicStepDefinitions } from '../workers/alert_triage/step_definitions';
import { continuousThreatHuntPublicStepDefinitions } from '../workers/continuous_threat_hunt/step_definitions';
import { REMOTE_INDEX_TARGETS_STEP_ID } from '../../common/step_types/remote_index_targets';
import { RESOLVE_PROPOSALS_STEP_ID } from '../../common/step_types/resolve_proposals';
import { CHECK_WORKER_DEPENDENCIES_STEP_ID } from '../../common/step_types/check_worker_dependencies';
import { RESOLVE_WORKER_RUN_VERDICT_STEP_ID } from '../../common/step_types/resolve_worker_run_verdict';
import { SUMMARIZE_INVESTIGATION_STEP_ID } from '../../common/step_types/summarize_investigation';
import { AlertZeroStepIcon } from './alertzero_step_icon';
import { registerAlertZeroPublicStepDefinitions } from '.';

const register = () => {
  const workflowsExtensions = workflowsExtensionsMock.createSetup();
  registerAlertZeroPublicStepDefinitions(workflowsExtensions);
  return workflowsExtensions;
};

const loadDefinitions = () => {
  const [[load]] = register().registerStepDefinitions.mock.calls;
  return load();
};

describe('AlertZero public step definitions', () => {
  it('registers every step with one loader, so none reaches the page-load bundle', () => {
    const workflowsExtensions = register();

    expect(workflowsExtensions.registerStepDefinition).not.toHaveBeenCalled();
    expect(workflowsExtensions.registerStepDefinitions).toHaveBeenCalledTimes(1);
  });

  // The workflow editor rejects a step type that the server registers but the client does not.
  it('resolves to every AlertZero step that a managed workflow uses in the editor', async () => {
    const resolved = await loadDefinitions();

    // Each Worker's step_definitions.test.ts checks the individual step ids of its list.
    expect(resolved.map(({ id }) => id)).toEqual([
      ReportWorkerOutcomeStepId,
      ...alertTriagePublicStepDefinitions.map(({ id }) => id),
      RESOLVE_PROPOSALS_STEP_ID,
      SUMMARIZE_INVESTIGATION_STEP_ID,
      ...continuousThreatHuntPublicStepDefinitions.map(({ id }) => id),
      REMOTE_INDEX_TARGETS_STEP_ID,
      RESOLVE_WORKER_RUN_VERDICT_STEP_ID,
      CHECK_WORKER_DEPENDENCIES_STEP_ID,
    ]);
  });

  it('gives every step the AlertZero icon', async () => {
    const resolved = await loadDefinitions();

    resolved.forEach((definition) => expect(definition).toHaveProperty('icon', AlertZeroStepIcon));
  });

  it('marks every step internal, since they only exist for the AlertZero managed workflows', async () => {
    const resolved = await loadDefinitions();

    resolved.forEach((definition) => expect(definition).toHaveProperty('exposure', 'internal'));
  });
});

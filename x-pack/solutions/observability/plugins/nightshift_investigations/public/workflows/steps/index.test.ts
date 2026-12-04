/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PublicStepDefinition } from '@kbn/workflows-extensions/public';
import { TriggerInvestigationStepId } from '../../../common/workflows/steps/trigger_investigation';
import { registerInvestigationsWorkflowSteps } from '.';

type Loader = () => Promise<readonly PublicStepDefinition[]>;

/** Steps that workflows users create also use, such as the ones automations generate. */
const OPEN_STEP_IDS = [TriggerInvestigationStepId, 'nightshift.followUpRecoveredAlert'];

const MANAGED_WORKFLOW_STEP_IDS = [
  'nightshift.ensureInvestigationAgent',
  'nightshift.resolveModel',
  'nightshift.sendNotifications',
  'nightshift.renderSlackMessage',
  'nightshift.handleInvestigationFailure',
  'nightshift.sweepInvestigationFailures',
  'nightshift.obtainSandbox',
  'nightshift.wikiHydrate',
  'nightshift.memoryMaterializeToSandbox',
  'nightshift.decisionTreeHydrate',
  'nightshift.composeHydrateNotifications',
  'nightshift.wikiOptimize',
  'nightshift.memoryOptimize',
  'nightshift.decisionTreePrepare',
  'nightshift.decisionTreeReinforce',
  'nightshift.onlineEvals.classifyRound',
  'nightshift.onlineEvals.score',
  'nightshift.onlineEvals.scoreMemory',
];

const loadDefinitions = async () => {
  const registerStepDefinitions = jest.fn();
  registerInvestigationsWorkflowSteps({ registerStepDefinitions });

  expect(registerStepDefinitions).toHaveBeenCalledTimes(1);
  const [loader]: [Loader] = registerStepDefinitions.mock.calls[0];
  return loader();
};

describe('registerInvestigationsWorkflowSteps', () => {
  it('registers every step the server registers with one loader', async () => {
    const definitions = await loadDefinitions();

    expect(definitions.map(({ id }) => id)).toEqual([
      ...OPEN_STEP_IDS,
      ...MANAGED_WORKFLOW_STEP_IDS,
    ]);
  });

  it('marks the steps only managed workflows use as managed_only', async () => {
    const definitions = await loadDefinitions();
    const exposureOf = (stepId: string) => definitions.find(({ id }) => id === stepId)?.exposure;

    expect(OPEN_STEP_IDS.map(exposureOf)).toEqual(OPEN_STEP_IDS.map(() => undefined));
    expect(MANAGED_WORKFLOW_STEP_IDS.map(exposureOf)).toEqual(
      MANAGED_WORKFLOW_STEP_IDS.map(() => 'managed_only')
    );
  });

  it('keeps the trigger investigation icon', async () => {
    const definitions = await loadDefinitions();

    expect(definitions.find(({ id }) => id === TriggerInvestigationStepId)).toHaveProperty('icon');
  });

  it('does nothing when workflowsExtensions is unavailable', () => {
    expect(() => registerInvestigationsWorkflowSteps(undefined)).not.toThrow();
  });
});

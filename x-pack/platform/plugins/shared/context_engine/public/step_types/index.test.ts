/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { workflowsExtensionsMock } from '@kbn/workflows-extensions/public/mocks';
import { registerContextEngineStepDefinitions } from '.';

const MANAGED_WORKFLOW_STEP_IDS = [
  'context-engine.getFeedbackContext',
  'context-engine.recordImprovements',
  'context-engine.getDreamingStatus',
  'context-engine.readSessionMemories',
  'context-engine.readSessionMemoryBatches',
  'context-engine.loadSessionMemories',
  'context-engine.readSessionTranscripts',
  'context-engine.loadSessionTranscripts',
  'context-engine.applyDreamChanges',
  'context-engine.applyDreamRelationships',
  'context-engine.getDreamingCursor',
  'context-engine.setDreamingCursor',
  'context-engine.resolveReviewItem',
];

const loadDefinitions = async () => {
  const workflowsExtensions = workflowsExtensionsMock.createSetup();
  registerContextEngineStepDefinitions(workflowsExtensions);

  expect(workflowsExtensions.registerStepDefinition).not.toHaveBeenCalled();
  expect(workflowsExtensions.registerStepDefinitions).toHaveBeenCalledTimes(1);
  const [[load]] = workflowsExtensions.registerStepDefinitions.mock.calls;
  return load();
};

describe('registerContextEngineStepDefinitions', () => {
  it('registers every step the server registers with one loader', async () => {
    const definitions = await loadDefinitions();

    expect(definitions.map(({ id }) => id)).toEqual([
      'context-engine.createKi',
      'context-engine.updateKi',
      'context-engine.deleteKi',
      'context-engine.verifyKi',
      'context-engine.gatherMaintenance',
      'context-engine.applyMaintenanceChanges',
      'context-engine.recordMaintenanceRun',
      ...MANAGED_WORKFLOW_STEP_IDS,
    ]);
  });

  it('marks the steps only managed workflows use as managed_only', async () => {
    const definitions = await loadDefinitions();

    expect(
      definitions
        .filter(({ id }) => MANAGED_WORKFLOW_STEP_IDS.includes(id))
        .map(({ exposure }) => exposure)
    ).toEqual(MANAGED_WORKFLOW_STEP_IDS.map(() => 'managed_only'));
  });
});

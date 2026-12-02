/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { workflowsExtensionsMock } from '@kbn/workflows-extensions/public/mocks';
import { registerKiStepDefinitions, registerUngatedStepDefinitions } from '.';

const MANAGED_WORKFLOW_STEP_IDS = [
  'context-engine.getFeedbackContext',
  'context-engine.recordImprovements',
  'context-engine.getDreamingStatus',
  'context-engine.readSessionMemories',
  'context-engine.readSessionTranscripts',
  'context-engine.applyDreamChanges',
  'context-engine.applyDreamRelationships',
];

describe('registerUngatedStepDefinitions', () => {
  it('registers the steps the server registers whatever the setting with one loader', async () => {
    const workflowsExtensions = workflowsExtensionsMock.createSetup();
    registerUngatedStepDefinitions(workflowsExtensions);

    expect(workflowsExtensions.registerStepDefinition).not.toHaveBeenCalled();
    expect(workflowsExtensions.registerStepDefinitions).toHaveBeenCalledTimes(1);
    const [[load]] = workflowsExtensions.registerStepDefinitions.mock.calls;
    const definitions = await load();

    expect(definitions.map(({ id }) => id)).toEqual([
      'context-engine.verifyKi',
      'context-engine.gatherMaintenance',
      'context-engine.applyMaintenanceChanges',
      'context-engine.recordMaintenanceRun',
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
    ]);
  });

  it('marks the steps only managed workflows use as internal', async () => {
    const workflowsExtensions = workflowsExtensionsMock.createSetup();
    registerUngatedStepDefinitions(workflowsExtensions);
    const [[load]] = workflowsExtensions.registerStepDefinitions.mock.calls;
    const definitions = await load();

    expect(
      definitions
        .filter(({ id }) => MANAGED_WORKFLOW_STEP_IDS.includes(id))
        .map(({ exposure }) => exposure)
    ).toEqual(MANAGED_WORKFLOW_STEP_IDS.map(() => 'internal'));
  });
});

describe('registerKiStepDefinitions', () => {
  const loadAll = async (isContextEngineEnabled: () => Promise<boolean>) => {
    const workflowsExtensions = workflowsExtensionsMock.createSetup();
    registerKiStepDefinitions({ workflowsExtensions, isContextEngineEnabled });
    return Promise.all(
      workflowsExtensions.registerStepDefinition.mock.calls.map(([definitionOrLoader]) =>
        typeof definitionOrLoader === 'function' ? definitionOrLoader() : definitionOrLoader
      )
    );
  };

  it('registers the KI steps when the Context Engine setting is on', async () => {
    const definitions = await loadAll(async () => true);

    expect(definitions.map((definition) => definition?.id)).toEqual([
      'context-engine.createKi',
      'context-engine.updateKi',
      'context-engine.deleteKi',
    ]);
  });

  it('skips the KI steps when the Context Engine setting is off', async () => {
    const definitions = await loadAll(async () => false);

    expect(definitions).toEqual([undefined, undefined, undefined]);
  });
});

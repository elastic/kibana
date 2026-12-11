/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowsExtensionsServerPluginSetup } from '@kbn/workflows-extensions/server';
import type { AiIndexService } from '../ai_indices/service';
import type { ImprovementsServiceApi } from '../improvements/service';
import type { SessionEventsService } from '../session_events/types';
import type { SessionMemoryService } from '../session_memory/types';
import { registerStepDefinitions } from '.';
import { mockKiStepTelemetry } from './test_utils';

describe('registerStepDefinitions', () => {
  it('registers the KI, feedback analysis and dreaming step definitions', () => {
    const definitions: Array<{ id: string }> = [];
    const workflowsExtensions = {
      registerStepDefinition: jest.fn((definition: { id: string }) => definitions.push(definition)),
    } as unknown as WorkflowsExtensionsServerPluginSetup;
    const telemetry = mockKiStepTelemetry();

    registerStepDefinitions({
      workflowsExtensions,
      getAiIndexService: () => ({}) as AiIndexService,
      isContextEngineEnabled: async () => true,
      isDreamingAvailable: async () => true,
      checkWritePrivilege: async () => true,
      ...telemetry,
      verifyKi: jest.fn(),
      getProposalsProvider: () => undefined,
      feedbackAnalysis: {
        getAiIndexService: () => ({}) as AiIndexService,
        getImprovementsService: () => ({}) as ImprovementsServiceApi,
        getAuditLogger: async () => undefined,
        isContextEngineEnabled: async () => true,
        isFeedbackLoopEnabled: async () => true,
        checkWritePrivilege: async () => true,
        logger: telemetry.logger,
      },
      dreaming: {
        getAiIndexService: () => ({}) as AiIndexService,
        isContextEngineEnabled: async () => true,
        isMemoryEnabled: async () => true,
        checkReadPrivilege: async () => true,
        getSessionMemoryService: async () => ({}) as SessionMemoryService,
        getSessionEventsService: async () => ({}) as SessionEventsService,
      },
    });

    expect(definitions.map((definition) => definition.id)).toEqual([
      'context-engine.createKi',
      'context-engine.updateKi',
      'context-engine.deleteKi',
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
      'context-engine.gatherMaintenance',
      'context-engine.applyMaintenanceChanges',
      'context-engine.resolveReviewItem',
      'context-engine.recordMaintenanceRun',
      'context-engine.getDreamingCursor',
      'context-engine.setDreamingCursor',
    ]);
  });
});

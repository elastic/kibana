/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowsExtensionsServerPluginSetup } from '@kbn/workflows-extensions/server';
import type {
  DreamingKiStepDependencies,
  DreamingStepDependencies,
  FeedbackAnalysisStepDependencies,
} from './helpers';
import type { ProposalsProvider } from '../proposals/provider';
import type { VerifyKi } from './verify_ki';
import { getCreateKiStepDefinition } from './create_ki';
import { getUpdateKiStepDefinition } from './update_ki';
import { getDeleteKiStepDefinition } from './delete_ki';
import { getFeedbackContextStepDefinition } from './feedback_context';
import { getRecordImprovementsStepDefinition } from './record_improvements';
import { getApplyDreamChangesStepDefinition } from './apply_dream_changes';
import { getApplyDreamRelationshipsStepDefinition } from './apply_dream_relationships';
import { getDreamingStatusStepDefinition } from './get_dreaming_status';
import { getReadSessionMemoriesStepDefinition } from './read_session_memories';
import { getReadSessionMemoryBatchesStepDefinition } from './read_session_memory_batches';
import { getLoadSessionMemoriesStepDefinition } from './load_session_memories';
import { getReadSessionTranscriptsStepDefinition } from './read_session_transcripts';
import { getLoadSessionTranscriptsStepDefinition } from './load_session_transcripts';
import { getGatherMaintenanceStepDefinition } from './gather_maintenance';
import { getApplyMaintenanceChangesStepDefinition } from './apply_maintenance_changes';
import { getRecordMaintenanceRunStepDefinition } from './record_maintenance_run';
import { getResolveReviewItemStepDefinition } from './resolve_review_item';
import {
  getGetDreamingCursorStepDefinition,
  getSetDreamingCursorStepDefinition,
} from './dreaming_cursor';

/** Registers the KI, feedback analysis and dreaming workflow steps. */
export const registerStepDefinitions = ({
  workflowsExtensions,
  feedbackAnalysis,
  dreaming,
  verifyKi,
  getProposalsProvider,
  ...deps
}: DreamingKiStepDependencies & {
  workflowsExtensions: WorkflowsExtensionsServerPluginSetup;
  feedbackAnalysis: FeedbackAnalysisStepDependencies;
  dreaming: DreamingStepDependencies;
  verifyKi: VerifyKi;
  getProposalsProvider: () => ProposalsProvider | undefined;
}): void => {
  workflowsExtensions.registerStepDefinition(getCreateKiStepDefinition({ ...deps, verifyKi }));
  workflowsExtensions.registerStepDefinition(getUpdateKiStepDefinition(deps));
  workflowsExtensions.registerStepDefinition(getDeleteKiStepDefinition(deps));
  workflowsExtensions.registerStepDefinition(getFeedbackContextStepDefinition(feedbackAnalysis));
  workflowsExtensions.registerStepDefinition(getRecordImprovementsStepDefinition(feedbackAnalysis));
  workflowsExtensions.registerStepDefinition(getDreamingStatusStepDefinition(dreaming));
  workflowsExtensions.registerStepDefinition(getReadSessionMemoriesStepDefinition(dreaming));
  workflowsExtensions.registerStepDefinition(getReadSessionMemoryBatchesStepDefinition(dreaming));
  workflowsExtensions.registerStepDefinition(getLoadSessionMemoriesStepDefinition(dreaming));
  workflowsExtensions.registerStepDefinition(getReadSessionTranscriptsStepDefinition(dreaming));
  workflowsExtensions.registerStepDefinition(getLoadSessionTranscriptsStepDefinition(dreaming));
  workflowsExtensions.registerStepDefinition(getApplyDreamChangesStepDefinition(deps));
  workflowsExtensions.registerStepDefinition(getApplyDreamRelationshipsStepDefinition(deps));
  const { getSessionMemoryService } = dreaming;
  workflowsExtensions.registerStepDefinition(
    getGatherMaintenanceStepDefinition({ ...deps, getSessionMemoryService })
  );
  workflowsExtensions.registerStepDefinition(
    getApplyMaintenanceChangesStepDefinition({
      ...deps,
      getSessionMemoryService,
      getProposalsProvider,
    })
  );
  workflowsExtensions.registerStepDefinition(
    getResolveReviewItemStepDefinition({ ...deps, getSessionMemoryService })
  );
  workflowsExtensions.registerStepDefinition(getRecordMaintenanceRunStepDefinition(deps));
  workflowsExtensions.registerStepDefinition(getGetDreamingCursorStepDefinition(deps));
  workflowsExtensions.registerStepDefinition(getSetDreamingCursorStepDefinition(deps));
};

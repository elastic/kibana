/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PublicStepDefinition } from '@kbn/workflows-extensions/public';
import { createKiStepDefinition } from './create_ki';
import { updateKiStepDefinition } from './update_ki';
import { deleteKiStepDefinition } from './delete_ki';
import { VerifyKiStepDefinition } from './verify_ki_step';
import { gatherMaintenanceStepDefinition } from './gather_maintenance';
import { applyMaintenanceChangesStepDefinition } from './apply_maintenance_changes';
import { recordMaintenanceRunStepDefinition } from './record_maintenance_run';
import { feedbackContextStepDefinition } from './feedback_context';
import { recordImprovementsStepDefinition } from './record_improvements';
import { getDreamingStatusStepDefinition } from './get_dreaming_status';
import { readSessionMemoriesStepDefinition } from './read_session_memories';
import { readSessionMemoryBatchesStepDefinition } from './read_session_memory_batches';
import { loadSessionMemoriesStepDefinition } from './load_session_memories';
import { readSessionTranscriptsStepDefinition } from './read_session_transcripts';
import { loadSessionTranscriptsStepDefinition } from './load_session_transcripts';
import { applyDreamChangesStepDefinition } from './apply_dream_changes';
import { applyDreamRelationshipsStepDefinition } from './apply_dream_relationships';
import {
  getDreamingCursorStepDefinition,
  setDreamingCursorStepDefinition,
} from './dreaming_cursor';
import { resolveReviewItemStepDefinition } from './resolve_review_item';

/** Every Context Engine workflow step, as the server registers them. */
export const contextEngineStepDefinitions: readonly PublicStepDefinition[] = [
  createKiStepDefinition,
  updateKiStepDefinition,
  deleteKiStepDefinition,
  VerifyKiStepDefinition,
  gatherMaintenanceStepDefinition,
  applyMaintenanceChangesStepDefinition,
  recordMaintenanceRunStepDefinition,
  feedbackContextStepDefinition,
  recordImprovementsStepDefinition,
  getDreamingStatusStepDefinition,
  readSessionMemoriesStepDefinition,
  readSessionMemoryBatchesStepDefinition,
  loadSessionMemoriesStepDefinition,
  readSessionTranscriptsStepDefinition,
  loadSessionTranscriptsStepDefinition,
  applyDreamChangesStepDefinition,
  applyDreamRelationshipsStepDefinition,
  getDreamingCursorStepDefinition,
  setDreamingCursorStepDefinition,
  resolveReviewItemStepDefinition,
];

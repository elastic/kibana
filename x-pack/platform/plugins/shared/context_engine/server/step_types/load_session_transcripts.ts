/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import {
  DEFAULT_TRANSCRIPTS_BATCH_TOKENS,
  toDreamingMemoryReference,
} from '../../common/step_types/dreaming_memory';
import { loadSessionTranscriptsStepCommonDefinition } from '../../common/step_types/load_session_transcripts';
import { loadSessionTranscripts } from '../dreaming/load_session_transcripts';
import type { DreamingStepDependencies } from './helpers';
import { assertAiIndexReadable } from './read_session_helpers';

/**
 * Loads the transcripts of the turns of one batch that `readSessionTranscripts` made. The store is
 * read as the internal user, after checking that the workflow user can read AI indices in the space.
 */
export const getLoadSessionTranscriptsStepDefinition = (deps: DreamingStepDependencies) =>
  createServerStepDefinition({
    ...loadSessionTranscriptsStepCommonDefinition,
    handler: async (context) => {
      const { spaceId } = context.contextManager.getContext().workflow;
      const {
        ai_index_id: aiIndexId,
        turns,
        batch_tokens: batchTokens = DEFAULT_TRANSCRIPTS_BATCH_TOKENS,
      } = context.input;
      if (!(await assertAiIndexReadable(deps, context, aiIndexId, spaceId))) {
        return { output: { memories: [], memory_refs: [] } };
      }
      const memories = await loadSessionTranscripts({
        sessionEvents: await deps.getSessionEventsService(),
        spaceId,
        aiIndexId,
        turns,
        batchTokens,
      });
      return { output: { memories, memory_refs: memories.map(toDreamingMemoryReference) } };
    },
  });

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import {
  DEFAULT_SESSION_MEMORIES_BATCH_SIZE,
  readSessionMemoryBatchesStepCommonDefinition,
} from '../../common/step_types/read_session_memory_batches';
import { DEFAULT_SESSION_MEMORIES_READ_SIZE } from '../../common/step_types/read_session_memories';
import { assertAiIndexReadable } from './read_session_helpers';
import { SESSION_MEMORY_ID_PREFIX } from '../dreaming/ids';
import type { DreamingStepDependencies } from './helpers';

const chunk = <T>(items: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size)
  );

/**
 * Reads the session memories saved for an AI index as batches of ids. The store is read as the internal user, after
 * checking that the workflow user can read AI indices in the space.
 */
export const getReadSessionMemoryBatchesStepDefinition = (deps: DreamingStepDependencies) =>
  createServerStepDefinition({
    ...readSessionMemoryBatchesStepCommonDefinition,
    handler: async (context) => {
      const { spaceId } = context.contextManager.getContext().workflow;
      const {
        ai_index_id: aiIndexId,
        since,
        after,
        size = DEFAULT_SESSION_MEMORIES_READ_SIZE,
        batch_size: batchSize = DEFAULT_SESSION_MEMORIES_BATCH_SIZE,
      } = context.input;
      const empty = { count: 0, batches: [], resume_from: '', resume_after_id: '' };
      if (!(await assertAiIndexReadable(deps, context, aiIndexId, spaceId))) {
        return { output: empty };
      }

      const { memories, next } = await (
        await deps.getSessionMemoryService()
      ).readRevised({
        space: spaceId,
        aiIndexId,
        since,
        ...(after && { after }),
        size,
      });
      return {
        output: {
          count: memories.length,
          batches: chunk(
            memories.map(({ id }) => `${SESSION_MEMORY_ID_PREFIX}${id}`),
            batchSize
          ),
          resume_from: next?.revisedAt ?? '',
          resume_after_id: next?.id ?? '',
        },
      };
    },
  });

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { loadSessionMemoriesStepCommonDefinition } from '../../common/step_types/load_session_memories';
import { SESSION_MEMORY_ID_PREFIX } from '../dreaming/ids';
import type { DreamingStepDependencies } from './helpers';
import { assertAiIndexReadable } from './read_session_helpers';
import { toMemory } from './read_session_memories';

/**
 * Loads the memories of one batch that `readSessionMemoryBatches` made. The store is read as the
 * internal user, after checking that the workflow user can read AI indices in the space.
 */
export const getLoadSessionMemoriesStepDefinition = (deps: DreamingStepDependencies) =>
  createServerStepDefinition({
    ...loadSessionMemoriesStepCommonDefinition,
    handler: async (context) => {
      const { spaceId } = context.contextManager.getContext().workflow;
      const { ai_index_id: aiIndexId, ids } = context.input;
      if (!(await assertAiIndexReadable(deps, context, aiIndexId, spaceId))) {
        return { output: { memories: [] } };
      }

      const memories = await (
        await deps.getSessionMemoryService()
      ).readByIds({
        space: spaceId,
        aiIndexId,
        ids: ids.map((id) =>
          id.startsWith(SESSION_MEMORY_ID_PREFIX) ? id.slice(SESSION_MEMORY_ID_PREFIX.length) : id
        ),
      });
      return { output: { memories: memories.map((memory) => toMemory(memory, spaceId)) } };
    },
  });

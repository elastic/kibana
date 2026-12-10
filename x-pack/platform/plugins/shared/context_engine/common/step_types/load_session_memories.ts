/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { i18n } from '@kbn/i18n';
import { MAX_DREAMING_STEP_MEMORIES } from '../dreaming';
import { aiIndexIdSchema } from './ki';
import { dreamingMemorySchema } from './dreaming_memory';

export const LOAD_SESSION_MEMORIES_STEP_ID = 'context-engine.loadSessionMemories' as const;

const MAX_MEMORY_ID_LENGTH = 512;

export const loadSessionMemoriesInputSchema = lazySchema(() =>
  z.object({
    ai_index_id: aiIndexIdSchema,
    ids: z
      .array(z.string().max(MAX_MEMORY_ID_LENGTH))
      .min(1)
      .max(MAX_DREAMING_STEP_MEMORIES)
      .describe('The memory ids of one batch, as readSessionMemoryBatches returned them'),
  })
);

export const loadSessionMemoriesOutputSchema = lazySchema(() =>
  z.object({
    memories: z
      .array(dreamingMemorySchema)
      .describe(
        'The latest revision of each memory of the batch, in the order given, shaped as the memories applyDreamChanges takes'
      ),
  })
);

export type LoadSessionMemoriesOutput = z.infer<typeof loadSessionMemoriesOutputSchema>;

export const loadSessionMemoriesStepCommonDefinition: CommonStepDefinition<
  typeof loadSessionMemoriesInputSchema,
  typeof loadSessionMemoriesOutputSchema
> = {
  id: LOAD_SESSION_MEMORIES_STEP_ID,
  label: i18n.translate('xpack.contextEngine.workflows.steps.loadSessionMemories.label', {
    defaultMessage: 'Load session memories',
  }),
  description: i18n.translate(
    'xpack.contextEngine.workflows.steps.loadSessionMemories.description',
    {
      defaultMessage: 'Load the memories of one batch that readSessionMemoryBatches made.',
    }
  ),
  category: StepCategory.Kibana,
  stability: 'tech_preview',
  exposure: 'managed_only',
  inputSchema: loadSessionMemoriesInputSchema,
  outputSchema: loadSessionMemoriesOutputSchema,
  documentation: {
    details: i18n.translate(
      'xpack.contextEngine.workflows.steps.loadSessionMemories.documentation.details',
      {
        defaultMessage:
          'Reads the latest revision of each memory of a batch from the session memory data ' +
          'stream, across all users of the space, so that a read carries no memories between ' +
          'steps. A memory forgotten since, or that no longer lists the AI index, is left out.',
      }
    ),
  },
};

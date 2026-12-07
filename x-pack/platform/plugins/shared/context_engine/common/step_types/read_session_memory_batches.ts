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
import {
  DEFAULT_SESSION_MEMORIES_READ_SIZE,
  MAX_SESSION_MEMORIES_READ_SIZE,
} from './read_session_memories';

export const READ_SESSION_MEMORY_BATCHES_STEP_ID =
  'context-engine.readSessionMemoryBatches' as const;

export const DEFAULT_SESSION_MEMORIES_BATCH_SIZE = 100;
const MAX_TIMESTAMP_LENGTH = 64;
const MAX_CURSOR_LENGTH = 512;

export const readSessionMemoryBatchesInputSchema = lazySchema(() =>
  z.object({
    ai_index_id: aiIndexIdSchema,
    since: z
      .string()
      .max(MAX_TIMESTAMP_LENGTH)
      .refine((value) => !Number.isNaN(Date.parse(value)), { message: 'Must be an ISO 8601 date.' })
      .describe('Read the memories remembered or revised since this ISO 8601 time'),
    after: z
      .string()
      .max(MAX_CURSOR_LENGTH)
      .optional()
      .describe(
        'The resume_after_id of the read that stopped at since: the memory id to continue after. Empty or omitted: read from since.'
      ),
    size: z
      .number()
      .int()
      .min(1)
      .max(MAX_SESSION_MEMORIES_READ_SIZE)
      .optional()
      .describe(
        `How many revisions to look at, oldest first. Defaults to ${DEFAULT_SESSION_MEMORIES_READ_SIZE}.`
      ),
    batch_size: z
      .number()
      .int()
      .min(1)
      .max(MAX_DREAMING_STEP_MEMORIES)
      .optional()
      .describe(
        `The most memories in one batch: what one model call reads. Defaults to ${DEFAULT_SESSION_MEMORIES_BATCH_SIZE}.`
      ),
  })
);

export const readSessionMemoryBatchesOutputSchema = lazySchema(() =>
  z.object({
    count: z.number().describe('How many memories the batches hold'),
    batches: z
      .array(z.array(z.string()))
      .describe(
        'The ids of the memories in batches for the model, a call each, oldest first. Pass each to loadSessionMemories for its memories'
      ),
    resume_from: z
      .string()
      .describe('Set when size cut the read: where the next read starts. Empty otherwise'),
    resume_after_id: z
      .string()
      .describe('Set when size cut the read: the memory id to pass as after. Empty otherwise'),
  })
);

export type ReadSessionMemoryBatchesOutput = z.infer<typeof readSessionMemoryBatchesOutputSchema>;

export const readSessionMemoryBatchesStepCommonDefinition: CommonStepDefinition<
  typeof readSessionMemoryBatchesInputSchema,
  typeof readSessionMemoryBatchesOutputSchema
> = {
  id: READ_SESSION_MEMORY_BATCHES_STEP_ID,
  label: i18n.translate('xpack.contextEngine.workflows.steps.readSessionMemoryBatches.label', {
    defaultMessage: 'Read session memory batches',
  }),
  description: i18n.translate(
    'xpack.contextEngine.workflows.steps.readSessionMemoryBatches.description',
    {
      defaultMessage:
        'Read the session memories agents saved for an AI index as batches of ids, for dreaming to consolidate.',
    }
  ),
  category: StepCategory.Kibana,
  stability: 'tech_preview',
  exposure: 'managed_only',
  inputSchema: readSessionMemoryBatchesInputSchema,
  outputSchema: readSessionMemoryBatchesOutputSchema,
  documentation: {
    details: i18n.translate(
      'xpack.contextEngine.workflows.steps.readSessionMemoryBatches.documentation.details',
      {
        defaultMessage:
          'Reads the session memory data stream for the memories that list the AI index and were ' +
          'remembered or revised since the given time, across all users of the space. A memory ' +
          'revised since is read once, as its latest revision, and a forgotten memory is left ' +
          'out. Returns the ids of the memories in batches, not the memories, so that a read ' +
          'carries no memories between steps: loadSessionMemories loads one batch.',
      }
    ),
  },
};

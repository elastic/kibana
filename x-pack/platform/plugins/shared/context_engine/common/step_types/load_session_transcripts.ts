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
  DEFAULT_TRANSCRIPTS_BATCH_TOKENS,
  MAX_TRANSCRIPTS_BATCH_TOKENS,
  dreamingMemoryReferenceSchema,
  dreamingMemorySchema,
} from './dreaming_memory';

export const LOAD_SESSION_TRANSCRIPTS_STEP_ID = 'context-engine.loadSessionTranscripts' as const;

/** A turn a batch holds, as found by a read: enough for `loadSessionTranscripts` to load it. */
export const sessionTurnRefSchema = lazySchema(() =>
  z.object({
    session_id: z.string(),
    turn_id: z.string(),
    parts: z
      .object({ from: z.number().int().min(0), to: z.number().int().min(1) })
      .optional()
      .describe(
        'Set when the turn is too long for one batch: the parts of it this batch holds, from inclusive, to exclusive'
      ),
  })
);

export type SessionTurnRef = z.infer<typeof sessionTurnRefSchema>;

export const loadSessionTranscriptsInputSchema = lazySchema(() =>
  z.object({
    ai_index_id: aiIndexIdSchema,
    turns: z
      .array(sessionTurnRefSchema)
      .min(1)
      .max(MAX_DREAMING_STEP_MEMORIES)
      .describe('The turns of one batch, as readSessionTranscripts returned them'),
    batch_tokens: z
      .number()
      .int()
      .min(1)
      .max(MAX_TRANSCRIPTS_BATCH_TOKENS)
      .optional()
      .describe(
        `The batch_tokens the batches were made with. Defaults to ${DEFAULT_TRANSCRIPTS_BATCH_TOKENS}.`
      ),
  })
);

export const loadSessionTranscriptsOutputSchema = lazySchema(() =>
  z.object({
    memories: z
      .array(dreamingMemorySchema)
      .describe(
        'One transcript per turn of the batch, or per part of a long turn, in the order given, shaped as the memories applyDreamChanges takes'
      ),
    memory_refs: z
      .array(dreamingMemoryReferenceSchema)
      .describe(
        'The id, update time and permissions of each transcript in memories, without its text: what applyDreamChanges takes as its memories, so the transcripts are not stored again as its input'
      ),
  })
);

export type LoadSessionTranscriptsOutput = z.infer<typeof loadSessionTranscriptsOutputSchema>;

export const loadSessionTranscriptsStepCommonDefinition: CommonStepDefinition<
  typeof loadSessionTranscriptsInputSchema,
  typeof loadSessionTranscriptsOutputSchema
> = {
  id: LOAD_SESSION_TRANSCRIPTS_STEP_ID,
  label: i18n.translate('xpack.contextEngine.workflows.steps.loadSessionTranscripts.label', {
    defaultMessage: 'Load session transcripts',
  }),
  description: i18n.translate(
    'xpack.contextEngine.workflows.steps.loadSessionTranscripts.description',
    {
      defaultMessage:
        'Rebuild the transcripts of the turns of one batch that readSessionTranscripts made.',
    }
  ),
  category: StepCategory.Kibana,
  stability: 'tech_preview',
  exposure: 'managed_only',
  inputSchema: loadSessionTranscriptsInputSchema,
  outputSchema: loadSessionTranscriptsOutputSchema,
  documentation: {
    details: i18n.translate(
      'xpack.contextEngine.workflows.steps.loadSessionTranscripts.documentation.details',
      {
        defaultMessage:
          'Loads the events of each turn of a batch from the session events data stream and ' +
          'rebuilds its transcript the way readSessionTranscripts does, so that a read carries ' +
          'no transcripts between steps. The turns must come from the session events of the AI index.',
      }
    ),
  },
};

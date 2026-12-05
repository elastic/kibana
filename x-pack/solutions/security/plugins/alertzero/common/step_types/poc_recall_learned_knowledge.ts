/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { z, lazySchema } from '@kbn/zod/v4';

/** POC, shared-memory reuse, correction and recent memory probes. Not product code. */
export const POC_RECALL_LEARNED_KNOWLEDGE_STEP_ID = 'alertzero.poc.recallLearnedKnowledge' as const;

const inputSchema = lazySchema(() =>
  z.object({
    query: z.string().trim().min(1).max(2000).describe('What to recall knowledge about.'),
    ai_index_ids: z
      .array(z.string().trim().min(1).max(256))
      .min(1)
      .max(10)
      .describe('The AI indices that hold the shared knowledge.'),
    follow_about: z
      .boolean()
      .default(true)
      .describe(
        'Also read the item each recalled fact is `about`, which Recall does not return on its own.'
      ),
    recent_memory_of: z
      .string()
      .trim()
      .min(1)
      .max(256)
      .optional()
      .describe(
        "Also read this identity's session memory as recent memory, such as another Worker's `service_account:<id>`. Reading another identity's memory needs `contextEngine:manage_memory`."
      ),
  })
);

const attributesSchema = () =>
  z
    .record(z.string(), z.json())
    .optional()
    .describe("The item's attributes, as Recall returns them.");

const itemSchema = lazySchema(() =>
  z.object({
    id: z.string(),
    ai_index_id: z.string(),
    content: z.string(),
    attributes: attributesSchema(),
  })
);

const recentMemorySchema = lazySchema(() =>
  z.object({
    id: z.string(),
    user_id: z.string(),
    session_id: z.string(),
    date: z.string().optional(),
    content: z.string(),
    attributes: attributesSchema(),
  })
);

const outputSchema = lazySchema(() =>
  z.object({
    recalled: z
      .array(
        itemSchema.extend({
          learned_from_recent: z
            .array(z.string())
            .optional()
            .describe('The recent memories, among those read, that this item cites as a source.'),
        })
      )
      .describe('What Recall returned, most relevant first.'),
    linked: z
      .array(itemSchema.extend({ about_of: z.array(z.string()) }))
      .describe('Items that recalled facts are `about` and that Recall did not return itself.'),
    text: z.string().describe('The recalled and linked items as one block for an agent prompt.'),
    recent: z
      .array(recentMemorySchema)
      .describe("What Recall returned from `recent_memory_of`'s session memory."),
    recent_error: z
      .string()
      .optional()
      .describe('Why the recent memory could not be read. The learned knowledge is read anyway.'),
    recent_text: z.string().describe('The recent memories as one block for an agent prompt.'),
  })
);

export const pocRecallLearnedKnowledgeStepCommonDefinition: CommonStepDefinition<
  typeof inputSchema,
  typeof outputSchema
> = {
  id: POC_RECALL_LEARNED_KNOWLEDGE_STEP_ID,
  label: 'Recall learned knowledge (POC)',
  description:
    "Recalls knowledge from Context Engine AI indices as the workflow's own identity, reads the item each recalled fact is about, and optionally reads another identity's session memory as recent memory.",
  category: StepCategory.KibanaSecurity,
  stability: 'tech_preview',
  exposure: 'internal',
  inputSchema,
  outputSchema,
};

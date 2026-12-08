/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { APPLIED_WRITE_STORES } from '@kbn/nightshift-shared';
import { lazySchema, z } from '@kbn/zod/v4';
import { toolCallsSchema, toolResultsSchema } from './tool_calls_schema';

const MAX_ROUND_TEXT_LENGTH = 65_536;

/**
 * Shared Zod input schema for post-execution optimizer steps that inspect a completed
 * Nightshift investigation round (`wikiOptimize`, `memoryOptimize`, `decisionTreePrepare`,
 * `decisionTreeReinforce`).
 */
export const investigationRoundInputsSchema = {
  prompt: lazySchema(() =>
    z.string().max(MAX_ROUND_TEXT_LENGTH).describe('The user message that started the round.')
  ),
  response: lazySchema(() =>
    z.string().max(MAX_ROUND_TEXT_LENGTH).describe("The assistant's final response for the round.")
  ),
  conversation_id: lazySchema(() =>
    z.string().max(1024).optional().describe('Conversation the round belongs to.')
  ),
  round_id: lazySchema(() =>
    z
      .string()
      .max(1024)
      .optional()
      .describe(
        'Id or positional/semantic alias (e.g. "0", "-1", "1st", "first", "last", "investigation_start") of the completed round.'
      )
  ),
  round_index: lazySchema(() =>
    z
      .number()
      .int()
      .optional()
      .describe(
        'Zero-based sequence index of the round in the conversation (supports negative offsets such as -1 for latest).'
      )
  ),
  tool_calls: toolCallsSchema.describe(
    'Investigator tool calls from this round. Shows the optimizer what the investigator queried.'
  ),
  tool_results: toolResultsSchema.describe(
    'Results of the investigator tool calls, keyed by tool_call_id. Shows the optimizer what each query returned.'
  ),
};

export const appliedWriteSchema = lazySchema(() =>
  z.object({
    store: z.enum(APPLIED_WRITE_STORES),
    item_id: z.string(),
    action: z.string(),
    version: z.union([z.string(), z.number()]).optional(),
    before_status: z.string().optional(),
    after_status: z.string().optional(),
    before_content: z.string().optional(),
    after_content: z.string().optional(),
    replaced_ids: z.array(z.string()).optional(),
  })
);

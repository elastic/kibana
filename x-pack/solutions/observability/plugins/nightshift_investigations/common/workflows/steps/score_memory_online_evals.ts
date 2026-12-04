/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { APPLIED_WRITE_STORES } from '@kbn/nightshift-shared';
import { toolCallsSchema, toolResultsSchema } from './tool_calls_schema';

const parseOptionalArray = (value: unknown): unknown[] => {
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
};

const optionalStringArraySchema = lazySchema(() =>
  z.preprocess(parseOptionalArray, z.array(z.string().max(1024)).max(500))
);

const appliedWriteInputSchema = lazySchema(() =>
  z.object({
    store: z.enum(APPLIED_WRITE_STORES),
    item_id: z.string().max(1024),
    action: z.string().max(128),
    version: z.union([z.string(), z.number()]).optional(),
    before_status: z.string().optional(),
    after_status: z.string().optional(),
    before_content: z.string().optional(),
    after_content: z.string().optional(),
    replaced_ids: z.array(z.string()).optional(),
    source_memory_ids: z.array(z.string()).optional(),
  })
);

const optionalAppliedWritesArraySchema = lazySchema(() =>
  z.preprocess(parseOptionalArray, z.array(appliedWriteInputSchema).max(200))
);

export const scoreMemoryOnlineEvalsStepInputSchema = lazySchema(() =>
  z.object({
    conversation_id: z
      .string()
      .max(1024)
      .optional()
      .describe('The investigation conversation id for the completed round.'),
    round_id: z
      .string()
      .max(1024)
      .optional()
      .describe('The completed conversation round id (or alias such as `last`).'),
    round_index: z
      .number()
      .int()
      .optional()
      .describe('Optional 0-based or negative round index selector.'),
    agent_id: z
      .string()
      .max(1024)
      .optional()
      .describe('Agent id that ran the investigation round.'),
    background_trace_id: z
      .string()
      .max(128)
      .optional()
      .describe('Deterministic T_background trace id from materialize.'),
    recalled_ids: optionalStringArraySchema
      .optional()
      .describe('Recalled Semantic Memory ids supplied to the round.'),
    hydrated_ids: optionalStringArraySchema
      .optional()
      .describe('Hydrated Wiki and Decision Tree ids supplied to the round.'),
    wiki_opened_ids: optionalStringArraySchema
      .optional()
      .describe('Wiki page ids opened by the agent during the round.'),
    memory_opened_ids: optionalStringArraySchema
      .optional()
      .describe('Semantic Memory ids opened by the agent during the round.'),
    decision_tree_opened_ids: optionalStringArraySchema
      .optional()
      .describe('Decision tree ids opened by the agent during the round.'),
    wiki_applied_writes: optionalAppliedWritesArraySchema
      .optional()
      .describe('Applied Wiki writes from optimize_wiki.'),
    memory_applied_writes: optionalAppliedWritesArraySchema
      .optional()
      .describe('Applied Semantic Memory writes from optimize_memory.'),
    decision_tree_applied_writes: optionalAppliedWritesArraySchema
      .optional()
      .describe('Applied Decision Tree and Learning writes from reinforce_decision_trees.'),
    tool_calls: toolCallsSchema
      .optional()
      .describe('Investigator tool calls from this round for fallback read extraction.'),
    tool_results: toolResultsSchema
      .optional()
      .describe('Investigator tool results from this round for fallback read extraction.'),
    sample_rate: z
      .number()
      .min(0)
      .max(1)
      .optional()
      .describe('Deterministic subsample rate in [0, 1] (default: 1.0).'),
  })
);

export const scoreMemoryOnlineEvalsStepSkipReasonSchema = lazySchema(() =>
  z.enum(['disabled', 'evals_unavailable', 'paused', 'nothing_to_score', 'not_sampled'])
);

export const scoreMemoryOnlineEvalsStepOutputSchema = lazySchema(() =>
  z.object({
    scored: z.boolean().describe('Whether a score event was sent.'),
    evaluator_count: z.number().optional().describe('Evaluators the event reports.'),
    failed_count: z.number().optional().describe('Evaluators that failed.'),
    skipped_count: z.number().optional().describe("Evaluators the round didn't have evidence for."),
    skip_reason: scoreMemoryOnlineEvalsStepSkipReasonSchema
      .optional()
      .describe('Why nothing was scored.'),
  })
);

export const scoreMemoryOnlineEvalsStepCommonDefinition: CommonStepDefinition<
  typeof scoreMemoryOnlineEvalsStepInputSchema,
  typeof scoreMemoryOnlineEvalsStepOutputSchema
> = {
  id: 'nightshift.onlineEvals.scoreMemory',
  label: 'Score Nightshift Memory Read and Write Quality for Online Evals',
  category: StepCategory.Ai,
  description:
    'Runs the registered memory read and write evaluators on the completed agent_optimize outputs and sends the scores as a telemetry event.',
  exposure: 'managed_only',
  inputSchema: scoreMemoryOnlineEvalsStepInputSchema,
  outputSchema: scoreMemoryOnlineEvalsStepOutputSchema,
};

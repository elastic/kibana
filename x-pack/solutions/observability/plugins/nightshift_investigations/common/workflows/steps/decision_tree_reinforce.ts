/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { MAX_KEYWORD_LENGTH } from '../..';
import { appliedWriteSchema, investigationRoundInputsSchema } from './investigation_round';

const MAX_INPUT_CHARS = 100_000;

export const decisionTreeReinforceStepInputSchema = lazySchema(() =>
  z.object({
    ...investigationRoundInputsSchema,
    message: z
      .string()
      .max(MAX_INPUT_CHARS)
      .describe('Turn message from nightshift.decisionTreePrepare.'),
    turn_kind: z
      .enum(['initial_investigation', 'feedback_reinforcement'])
      .describe('Turn kind from nightshift.decisionTreePrepare. Picks the tool set.'),
    connector_id: z
      .string()
      .max(MAX_KEYWORD_LENGTH)
      .optional()
      .describe('Inference connector for the reinforcement run.'),
    background_trace_id: z
      .string()
      .max(128)
      .optional()
      .describe('Deterministic T_background trace id from materialize.'),
    replay: z
      .boolean()
      .optional()
      .describe(
        'True when the round is a recorded transcript an evaluation replays: reinforcement learns from tool_calls and tool_results instead of reading the conversation.'
      ),
  })
);

export const decisionTreeReinforceStepOutputSchema = lazySchema(() =>
  z.object({
    message: z.string().describe("The reinforcement agent's final response."),
    skipped: z.boolean().optional(),
    applied_writes: z
      .array(appliedWriteSchema)
      .optional()
      .describe('Decision tree and learning writes applied during this reinforcement turn.'),
    conversation_id: z
      .string()
      .max(MAX_KEYWORD_LENGTH)
      .optional()
      .describe('Conversation that holds this reinforcement run.'),
    trace_id: z
      .string()
      .max(MAX_KEYWORD_LENGTH)
      .optional()
      .describe('Agent Builder trace of this reinforcement run, when tracing recorded one.'),
    submit_rejected: z
      .boolean()
      .optional()
      .describe('True when the last submit call returned a tool error.'),
    submissions_json: z
      .string()
      .describe(
        'JSON array of nightshift_submit_optimizer_result arguments, in call order. Empty when the agent did not submit.'
      ),
  })
);

export const decisionTreeReinforceStepCommonDefinition: CommonStepDefinition<
  typeof decisionTreeReinforceStepInputSchema,
  typeof decisionTreeReinforceStepOutputSchema
> = {
  id: 'nightshift.decisionTreeReinforce',
  label: 'Run Decision Tree Reinforcement',
  category: StepCategory.Ai,
  description:
    "Runs the reinforcement agent with the investigator's round as conversation history (its " +
    'tool calls and their results as real tool messages), followed by the prepared turn message.',
  exposure: 'managed_only',
  inputSchema: decisionTreeReinforceStepInputSchema,
  outputSchema: decisionTreeReinforceStepOutputSchema,
};

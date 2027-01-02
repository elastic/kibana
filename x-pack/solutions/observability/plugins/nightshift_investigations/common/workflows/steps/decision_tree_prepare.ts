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
import { toolCallsSchema, toolResultsSchema } from './tool_calls_schema';
import { investigationRoundInputsSchema } from './investigation_round';

export const decisionTreePrepareStepInputSchema = lazySchema(() =>
  z.object({
    prompt: investigationRoundInputsSchema.prompt.optional(),
    response: investigationRoundInputsSchema.response.optional(),
    connector_id: z
      .string()
      .max(MAX_KEYWORD_LENGTH)
      .optional()
      .describe('Strict model override for a direct run.'),
    round_connector_id: z
      .string()
      .max(MAX_KEYWORD_LENGTH)
      .optional()
      .describe('Inference connector the triggering agent used for this round.'),
    conversation_id: z
      .string()
      .max(512)
      .optional()
      .describe('The investigation (conversation) the round belongs to.'),
    round_id: z.string().max(1024).optional().describe('The completed round.'),
    agent_id: z
      .string()
      .max(1024)
      .optional()
      .describe('Agent id that produced the round. Rounds from other agents are skipped.'),
    tool_calls: toolCallsSchema.describe(
      'Investigator tool calls from this round. Used to see which decision-tree files were read.'
    ),
    tool_results: toolResultsSchema.describe(
      'Results of the investigator tool calls, keyed by tool_call_id.'
    ),
    background_trace_id: z
      .string()
      .max(128)
      .optional()
      .describe('Deterministic T_background trace id from materialize.'),
    round_trace_id: z
      .string()
      .max(128)
      .optional()
      .describe("Trace id of the agent run for this round, so the step's spans join it."),
    replay: z
      .boolean()
      .optional()
      .describe('True when the round is a recorded transcript an evaluation replays.'),
    replay_causal_confirmed: z
      .boolean()
      .optional()
      .describe(
        'Replays only: run the round as a follow-up whose causal check returned this verdict.'
      ),
  })
);

export const decisionTreePrepareStepOutputSchema = lazySchema(() =>
  z.object({
    message: z.string().describe('Message to hand the reinforcement agent.'),
    tree_count: z.number().describe('Number of decision trees the agent may edit.'),
    opened_ids: z
      .array(z.string())
      .optional()
      .describe('Canonical symptom:<slug> tree ids opened by the investigator this round.'),
    turn_kind: z
      .enum(['initial_investigation', 'feedback_reinforcement'])
      .describe('Whether this round seeds the trees or follows up on them.'),
    skipped: z.boolean().describe('True when this round is not eligible for reinforcement.'),
    causal_check: z
      .object({
        is_feedback: z.boolean().describe('The human message speaks to the root cause.'),
        causal_confirmed: z
          .boolean()
          .describe('The investigation data shows the cause the message states.'),
        causal_summary: z.string().describe('What was confirmed, or which evidence is missing.'),
        learning: z.string().describe('What the human taught the investigator.'),
      })
      .optional()
      .describe('For a follow-up with trees to edit: what its causal check found.'),
  })
);

export const decisionTreePrepareStepCommonDefinition: CommonStepDefinition<
  typeof decisionTreePrepareStepInputSchema,
  typeof decisionTreePrepareStepOutputSchema
> = {
  id: 'nightshift.decisionTreePrepare',
  label: 'Prepare Decision Tree Reinforcement Turn',
  category: StepCategory.Ai,
  description:
    'Builds the closing reinforcement message for a completed investigation round: the decision ' +
    'trees available to edit, the learnings already on file, and the turn script. A follow-up ' +
    'round only edits the trees of its own investigation, and is skipped when there are none. ' +
    'A follow-up that has trees gets one LLM causal check: only a cause the investigation data ' +
    'shows reinforces a path.',
  exposure: 'internal',
  inputSchema: decisionTreePrepareStepInputSchema,
  outputSchema: decisionTreePrepareStepOutputSchema,
};

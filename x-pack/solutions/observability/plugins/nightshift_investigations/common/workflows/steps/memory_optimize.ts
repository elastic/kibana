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

export const memoryOptimizeStepInputSchema = lazySchema(() =>
  z.object({
    ...investigationRoundInputsSchema,
    agent_id: z
      .string()
      .max(1024)
      .optional()
      .describe('Supported agent policy selector; never used as a storage boundary.'),
    recalled_ids: z
      .array(z.string().max(2_000))
      .max(100)
      .optional()
      .describe('Semantic Memory ids persisted on the completed conversation round.'),
    sandbox_id: z
      .string()
      .max(1024)
      .optional()
      .describe(
        'Workspace key from nightshift.obtainSandbox. Already space-scoped. ' +
          'Omit when there is no conversation sandbox.'
      ),
    connector_id: z
      .string()
      .max(MAX_KEYWORD_LENGTH)
      .optional()
      .describe('Strict model override for a direct run. Fails when the id does not resolve.'),
    round_connector_id: z
      .string()
      .max(MAX_KEYWORD_LENGTH)
      .optional()
      .describe('Inference connector the triggering agent used for this round.'),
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
  })
);

export const memoryOptimizeStepOutputSchema = lazySchema(() =>
  z.object({
    status: z.literal('ok').describe('The memory optimizer finished without throwing.'),
    skipped: z.boolean().optional(),
    opened_ids: z
      .array(z.string())
      .optional()
      .describe('Canonical Semantic Memory ids opened by the investigator this round.'),
    applied_writes: z
      .array(appliedWriteSchema)
      .optional()
      .describe('Semantic Memory writes applied during this round.'),
  })
);

export const memoryOptimizeStepCommonDefinition: CommonStepDefinition<
  typeof memoryOptimizeStepInputSchema,
  typeof memoryOptimizeStepOutputSchema
> = {
  id: 'nightshift.memoryOptimize',
  label: 'Optimize Nightshift Semantic Memory',
  category: StepCategory.Ai,
  description:
    'Labels recalled Semantic Memory pages from a completed investigation round and ' +
    'extracts durable customer-environment facts into the Semantic Memory index.',
  exposure: 'managed_only',
  inputSchema: memoryOptimizeStepInputSchema,
  outputSchema: memoryOptimizeStepOutputSchema,
};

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

export const wikiOptimizeStepInputSchema = lazySchema(() =>
  z.object({
    ...investigationRoundInputsSchema,
    agent_id: z.string().max(1024).optional().describe('Agent id that produced the round.'),
    sandbox_id: z
      .string()
      .max(1024)
      .optional()
      .describe('Workspace key from nightshift.obtainSandbox. Already space-scoped.'),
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

export const wikiOptimizeStepOutputSchema = lazySchema(() =>
  z.object({
    status: z.literal('ok').describe('The optimizer finished without throwing.'),
    skipped: z.boolean().optional(),
    opened_ids: z
      .array(z.string())
      .optional()
      .describe('Canonical Wiki page ids opened by the investigator this round.'),
    applied_writes: z
      .array(appliedWriteSchema)
      .optional()
      .describe('Wiki page writes applied during this round.'),
  })
);

export const wikiOptimizeStepCommonDefinition: CommonStepDefinition<
  typeof wikiOptimizeStepInputSchema,
  typeof wikiOptimizeStepOutputSchema
> = {
  id: 'nightshift.wikiOptimize',
  label: 'Optimize Nightshift Wiki',
  category: StepCategory.Ai,
  description:
    'Proposes Wiki edits from a completed investigation round and writes them ' +
    'to the Context Engine AI index. sandbox_id identifies the workspace this round used; ' +
    'the optimizer currently reads the transcript, not the sandbox files.',
  exposure: 'managed_only',
  inputSchema: wikiOptimizeStepInputSchema,
  outputSchema: wikiOptimizeStepOutputSchema,
};

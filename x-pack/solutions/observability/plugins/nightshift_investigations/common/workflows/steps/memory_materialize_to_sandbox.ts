/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';

export const memoryMaterializeToSandboxStepInputSchema = lazySchema(() =>
  z.object({
    sandbox_id: z
      .string()
      .min(1)
      .max(1024)
      .describe('Workspace key from nightshift.obtainSandbox. Already space-scoped.'),
    prompt: z
      .string()
      .max(65_536)
      .optional()
      .describe('The user message for this round, used as a memory search query when present.'),
    agent_id: z
      .string()
      .max(1024)
      .optional()
      .describe('Agent whose memory store to materialize. Missing agent_id skips memory.'),
    conversation_id: z
      .string()
      .max(1024)
      .optional()
      .describe('Agent Builder conversation id for telemetry correlation.'),
  })
);

export const memoryMaterializeToSandboxStepOutputSchema = lazySchema(() =>
  z.object({
    sandbox_id: z.string().describe('Sandbox that received the memory pages.'),
    skipped: z.boolean().optional(),
    failed: z.boolean().optional().describe('The write failed; its contents may be incomplete.'),
    recalled_ids: z
      .array(z.string())
      .describe('Memory page ids recalled for this exact conversation round.'),
    notification: z
      .string()
      .describe(
        'Markdown fragment listing memory pages new this turn, empty when there were none. ' +
          'On failure, the incomplete-materialization notice for /workspace/memories.'
      ),
  })
);

export const memoryMaterializeToSandboxStepCommonDefinition: CommonStepDefinition<
  typeof memoryMaterializeToSandboxStepInputSchema,
  typeof memoryMaterializeToSandboxStepOutputSchema
> = {
  id: 'nightshift.memoryMaterializeToSandbox',
  label: 'Materialize Nightshift Semantic Memory to Sandbox',
  category: StepCategory.Ai,
  description:
    'Writes ranked Semantic Memory pages into /workspace/memories for the sandbox obtained ' +
    'earlier in this workflow. Does not allocate; uses sandbox_id as-is.',
  exposure: 'managed_only',
  inputSchema: memoryMaterializeToSandboxStepInputSchema,
  outputSchema: memoryMaterializeToSandboxStepOutputSchema,
};

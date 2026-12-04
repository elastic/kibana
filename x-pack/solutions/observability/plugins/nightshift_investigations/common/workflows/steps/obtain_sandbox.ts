/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';

export const obtainSandboxStepInputSchema = lazySchema(() =>
  z.object({
    conversation_id: z
      .string()
      .min(1)
      .max(1024)
      .describe('Unscoped conversation id from the Agent Builder hook.'),
    required: z
      .boolean()
      .optional()
      .describe(
        'When false, a missing sandbox config skips allocate and still returns sandbox_id. ' +
          'Hydrate leaves this unset (fail closed). Optimize sets false so transcript ' +
          'extraction still runs.'
      ),
  })
);

export const obtainSandboxStepOutputSchema = lazySchema(() =>
  z.object({
    sandbox_id: z
      .string()
      .describe('Workspace key (`<space>__<conversation>`). Pass this to every writer.'),
    conversation_id: z.string().describe('Unscoped conversation id from the hook.'),
    skipped: z.boolean().optional(),
  })
);

export const obtainSandboxStepCommonDefinition: CommonStepDefinition<
  typeof obtainSandboxStepInputSchema,
  typeof obtainSandboxStepOutputSchema
> = {
  id: 'nightshift.obtainSandbox',
  label: 'Obtain Nightshift Sandbox',
  category: StepCategory.Ai,
  description:
    'Allocates the conversation sandbox and returns the space-scoped sandbox_id ' +
    'that hydrate, agent tools, and optimize must share.',
  exposure: 'managed_only',
  inputSchema: obtainSandboxStepInputSchema,
  outputSchema: obtainSandboxStepOutputSchema,
};

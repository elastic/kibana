/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';

export const wikiHydrateStepInputSchema = lazySchema(() =>
  z
    .object({
      sandbox_id: z
        .string()
        .min(1)
        .max(1024)
        .optional()
        .describe('Workspace key from nightshift.obtainSandbox. Already space-scoped.'),
      conversation_id: z
        .string()
        .min(1)
        .max(1024)
        .optional()
        .describe('Legacy unscoped conversation id. Scoped using the workflow Space.'),
    })
    .refine(
      ({ sandbox_id: sandboxId, conversation_id: conversationId }) => {
        return sandboxId !== undefined || conversationId !== undefined;
      },
      { message: 'Either sandbox_id or conversation_id is required.' }
    )
);

export const wikiHydrateStepOutputSchema = lazySchema(() =>
  z.object({
    sandbox_id: z.string().describe('Sandbox that was hydrated.'),
    conversation_id: z.string().describe('Unscoped conversation id for legacy consumers.'),
    hydrated_ids: z
      .array(z.string())
      .optional()
      .describe('Canonical Wiki page ids materialized into the sandbox.'),
    skipped: z.boolean().optional(),
    failed: z.boolean().optional().describe('The write failed; its contents may be incomplete.'),
    notification: z
      .string()
      .describe(
        'Empty on success. On failure, the incomplete-materialization notice for ' +
          '/workspace/wiki.'
      ),
  })
);

export const wikiHydrateStepCommonDefinition: CommonStepDefinition<
  typeof wikiHydrateStepInputSchema,
  typeof wikiHydrateStepOutputSchema
> = {
  id: 'nightshift.wikiHydrate',
  label: 'Hydrate nightshift Wiki into Sandbox',
  category: StepCategory.Ai,
  description:
    'Writes the current Wiki into /workspace/wiki for the sandbox obtained ' +
    'earlier in this workflow. Does not allocate; accepts its sandbox_id or a legacy conversation_id.',
  exposure: 'managed_only',
  inputSchema: wikiHydrateStepInputSchema,
  outputSchema: wikiHydrateStepOutputSchema,
};

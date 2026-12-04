/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';

export const sweepInvestigationFailuresStepInputSchema = lazySchema(() => z.object({}));

export const MAX_BLOCKING_ATTEMPTS = 3;
export const sweepInvestigationFailuresRetrySchema = lazySchema(() =>
  z.object({
    execution_id: z.string().min(1).max(500),
    attempts: z.number().int().min(1).max(MAX_BLOCKING_ATTEMPTS),
  })
);
export const sweepInvestigationFailuresCheckpointSchema = lazySchema(() =>
  z.object({
    completed_through: z.iso.datetime().optional(),
    through: z.iso.datetime().optional(),
    after_id: z.string().min(1).max(500).optional(),
    retry: sweepInvestigationFailuresRetrySchema.optional(),
  })
);
export const sweepInvestigationFailuresStepOutputSchema = lazySchema(() =>
  z.object({
    checked: z.number(),
    errors: z.number(),
    checkpoint: sweepInvestigationFailuresCheckpointSchema,
  })
);

export const sweepInvestigationFailuresStepCommonDefinition: CommonStepDefinition<
  typeof sweepInvestigationFailuresStepInputSchema,
  typeof sweepInvestigationFailuresStepOutputSchema
> = {
  id: 'nightshift.sweepInvestigationFailures',
  label: 'Reconcile nightshift investigation failures',
  description: 'Reports persisted failed, timed-out and cancelled investigation executions.',
  exposure: 'managed_only',
  category: StepCategory.Ai,
  inputSchema: sweepInvestigationFailuresStepInputSchema,
  outputSchema: sweepInvestigationFailuresStepOutputSchema,
};

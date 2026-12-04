/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { MAX_TEXT_LENGTH } from '@kbn/significant-events-schema';
import { MAX_KEYWORD_LENGTH } from '../..';

export const handleInvestigationFailureStepInputSchema = lazySchema(() =>
  z.object({
    investigation_id: z.string().min(1).max(MAX_KEYWORD_LENGTH),
    reason: z.string().max(MAX_TEXT_LENGTH),
  })
);

export const handleInvestigationFailureStepOutputSchema = lazySchema(() =>
  z.object({ sent: z.number(), failed: z.number(), unconfirmed: z.number() })
);

export const handleInvestigationFailureStepCommonDefinition: CommonStepDefinition<
  typeof handleInvestigationFailureStepInputSchema,
  typeof handleInvestigationFailureStepOutputSchema
> = {
  id: 'nightshift.handleInvestigationFailure',
  label: 'Handle Nightshift Investigation Failure',
  category: StepCategory.Ai,
  description:
    'Records an investigation run and reports its failure through lifecycle notifications.',
  exposure: 'managed_only',
  inputSchema: handleInvestigationFailureStepInputSchema,
  outputSchema: handleInvestigationFailureStepOutputSchema,
};

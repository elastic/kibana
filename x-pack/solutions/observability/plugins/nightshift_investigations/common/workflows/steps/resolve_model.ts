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

export const resolveModelStepInputSchema = lazySchema(() =>
  z.object({
    step: z.literal('investigation'),
    connector_id: z.string().max(MAX_KEYWORD_LENGTH).optional(),
    round_connector_id: z.string().max(MAX_KEYWORD_LENGTH).optional(),
  })
);

export const resolveModelStepOutputSchema = lazySchema(() =>
  z.object({
    connector_id: z.string(),
  })
);

export const resolveModelStepCommonDefinition: CommonStepDefinition<
  typeof resolveModelStepInputSchema,
  typeof resolveModelStepOutputSchema
> = {
  id: 'nightshift.resolveModel',
  label: 'Resolve nightshift model',
  category: StepCategory.Ai,
  description: 'Validates and resolves the model used by a nightshift investigation step.',
  exposure: 'managed_only',
  inputSchema: resolveModelStepInputSchema,
  outputSchema: resolveModelStepOutputSchema,
};

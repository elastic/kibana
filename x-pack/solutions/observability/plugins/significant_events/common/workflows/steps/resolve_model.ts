/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { MAX_ID_LENGTH, type NightshiftModelStep } from '@kbn/significant-events-schema';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { lazySchema, z } from '@kbn/zod/v4';

const significantEventsModelSteps = [
  'discovery',
  'detectionsLearning',
  'kiExtraction',
  'kiQueryGeneration',
] as const satisfies readonly NightshiftModelStep[];

export const resolveModelInputSchema = lazySchema(() =>
  z.object({
    step: z.enum(significantEventsModelSteps),
    connector_id: z.string().max(MAX_ID_LENGTH).optional(),
  })
);

export const resolveModelOutputSchema = lazySchema(() =>
  z.object({
    connector_id: z.string().max(MAX_ID_LENGTH),
  })
);

export const resolveModelStepCommonDefinition: CommonStepDefinition<
  typeof resolveModelInputSchema,
  typeof resolveModelOutputSchema
> = {
  id: 'significantEvents.resolveModel',
  label: i18n.translate('xpack.significantEvents.workflows.resolveModelStepLabel', {
    defaultMessage: 'Resolve significant events model',
  }),
  category: StepCategory.Ai,
  description: i18n.translate('xpack.significantEvents.workflows.resolveModelStepDescription', {
    defaultMessage: 'Validates and resolves the model used by a significant events step.',
  }),
  exposure: 'internal',
  inputSchema: resolveModelInputSchema,
  outputSchema: resolveModelOutputSchema,
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { lazySchema, z } from '@kbn/zod/v4';

export const detectionsLearningEnabledInputSchema = lazySchema(() => z.object({}));

export const detectionsLearningEnabledOutputSchema = lazySchema(() =>
  z.object({
    enabled: z
      .boolean()
      .describe('Whether xpack.significantEvents.detectionsLearning.enabled is true.'),
    has_enabled_source: z
      .boolean()
      .describe(
        'Whether this space has at least one enabled Nightshift source. False when learning is disabled, without reading the catalog.'
      ),
  })
);

export const detectionsLearningEnabledStepCommonDefinition: CommonStepDefinition<
  typeof detectionsLearningEnabledInputSchema,
  typeof detectionsLearningEnabledOutputSchema
> = {
  id: 'significantEvents.detectionsLearningEnabled',
  label: i18n.translate('xpack.significantEvents.workflows.detectionsLearningEnabledStepLabel', {
    defaultMessage: 'Detections learning enabled',
  }),
  category: StepCategory.FlowControl,
  description: i18n.translate(
    'xpack.significantEvents.workflows.detectionsLearningEnabledStepDescription',
    {
      defaultMessage:
        'Reads xpack.significantEvents.detectionsLearning.enabled and, when that flag is on, whether this space has an enabled Nightshift source. Learning runs only when both are true.',
    }
  ),
  exposure: 'internal',
  inputSchema: detectionsLearningEnabledInputSchema,
  outputSchema: detectionsLearningEnabledOutputSchema,
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { lazySchema, z } from '@kbn/zod/v4';
import type { BaseStepDefinition } from '@kbn/workflows';
import { StepCategory } from '@kbn/workflows';

export const InvestigationRoundAttributionStepId =
  'nightshift.investigationRoundAttribution' as const;

export const investigationRoundAttributionStepInputSchema = lazySchema(() =>
  z.object({
    executionId: z
      .string()
      .min(1)
      .max(1024)
      .describe('`event.executionId` of the trigger: the round timeline execution id.'),
    conversationId: z.string().min(1).max(1024).describe('`event.conversationId` of the trigger.'),
  })
);

export const investigationRoundAttributionStepOutputSchema = lazySchema(() =>
  z.object({
    round_id: z.string().nullable(),
    round_started_at: z.string().nullable(),
    round_status: z.string().nullable(),
    is_nightshift_converse_round: z
      .boolean()
      .describe(
        'The Nightshift investigation agent ran the round outside every workflow run window, so it came from a chat turn. False on any read error.'
      ),
    reason: z
      .string()
      .nullable()
      .describe('Why the round was treated as a workflow round or skipped.'),
  })
);

export const investigationRoundAttributionStepCommonDefinition: BaseStepDefinition<
  typeof investigationRoundAttributionStepInputSchema,
  typeof investigationRoundAttributionStepOutputSchema
> = {
  id: InvestigationRoundAttributionStepId,
  label: i18n.translate(
    'xpack.nightshiftInvestigations.steps.investigationRoundAttribution.label',
    { defaultMessage: 'Attribute an Investigation Round' }
  ),
  category: StepCategory.Ai,
  description: i18n.translate(
    'xpack.nightshiftInvestigations.steps.investigationRoundAttribution.description',
    {
      defaultMessage:
        'Finds the conversation round behind a timeline execution id and reports whether it was started by an investigation workflow run (by time window) or by a chat turn.',
    }
  ),
  inputSchema: investigationRoundAttributionStepInputSchema,
  outputSchema: investigationRoundAttributionStepOutputSchema,
};

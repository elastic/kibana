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
import { notificationPhaseSchema } from '@kbn/nightshift-shared';
import { MAX_KEYWORD_LENGTH } from '../..';

export const renderSlackMessageStepInputSchema = lazySchema(() =>
  z.object({
    investigation_id: z.string().min(1).max(MAX_KEYWORD_LENGTH),
    phase: notificationPhaseSchema,
    reason: z.string().max(MAX_TEXT_LENGTH).optional(),
  })
);

export const renderSlackMessageStepOutputSchema = lazySchema(() =>
  z.object({
    text: z.string().describe('Fallback and notification text'),
    blocks: z.array(z.looseObject({ type: z.string() })).describe('Slack Block Kit blocks'),
  })
);

export const renderSlackMessageStepCommonDefinition: CommonStepDefinition<
  typeof renderSlackMessageStepInputSchema,
  typeof renderSlackMessageStepOutputSchema
> = {
  id: 'nightshift.renderSlackMessage',
  label: 'Render nightshift Slack message',
  category: StepCategory.Ai,
  description:
    'Renders an investigation lifecycle message as Slack Block Kit blocks with fallback text.',
  exposure: 'internal',
  inputSchema: renderSlackMessageStepInputSchema,
  outputSchema: renderSlackMessageStepOutputSchema,
};

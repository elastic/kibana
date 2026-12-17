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

export const sendNotificationsStepInputSchema = lazySchema(() =>
  z.object({
    investigation_id: z
      .string()
      .min(1)
      .max(MAX_KEYWORD_LENGTH)
      .describe('The investigation receiving lifecycle notifications'),
    phase: notificationPhaseSchema,
    reason: z.string().max(MAX_TEXT_LENGTH).optional(),
  })
);

export const sendNotificationsStepOutputSchema = lazySchema(() =>
  z.object({
    sent: z.number().describe('Destinations that received the message in this run'),
    failed: z.number().describe('Destinations whose delivery failed in this run'),
    unconfirmed: z.number().describe('Attempts without a confirmed delivery result'),
  })
);

export const sendNotificationsStepCommonDefinition: CommonStepDefinition<
  typeof sendNotificationsStepInputSchema,
  typeof sendNotificationsStepOutputSchema
> = {
  id: 'nightshift.sendNotifications',
  label: 'Send Nightshift Notifications',
  category: StepCategory.Ai,
  description:
    'Sends investigation lifecycle messages and records their delivery in the notification routing attachment.',
  exposure: 'internal',
  inputSchema: sendNotificationsStepInputSchema,
  outputSchema: sendNotificationsStepOutputSchema,
};

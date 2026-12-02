/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { CLASSIFY_ROUND_SKIP_REASONS, skipClassification } from '../online_evals/classify_round';

const inputSchema = lazySchema(() =>
  z.object({
    investigation_id: z.string().min(1).max(1024).describe('The investigation the run belongs to.'),
    follow_up: z
      .string()
      .max(100)
      .optional()
      .describe('`inputs.context.follow_up` of the run; `alert_recovered` for a recovery round.'),
    investigation_started_at: z
      .string()
      .max(100)
      .refine((value) => !Number.isNaN(Date.parse(value)), 'Must be a date')
      .describe('When the investigation workflow run started (`execution.startedAt`).'),
  })
);

const skipReasonSchema = lazySchema(() => z.enum(CLASSIFY_ROUND_SKIP_REASONS));

export const classifyOnlineEvalsRoundStepDefinition = () =>
  createServerStepDefinition({
    id: 'nightshift.onlineEvals.classifyRound',
    label: 'Classify an Investigation Round for Online Evals',
    category: StepCategory.Ai,
    description:
      'Kept for investigation workflow runs that still call it. The investigation agent starts online evals after every completed round, so this step never scores: it always reports that there is no round to score.',
    inputSchema,
    outputSchema: z.object({
      should_score: z.boolean().describe('Always false.'),
      round_kind: z.enum(['initial', 'follow_up', 'alert_recovery']).optional(),
      round_id: z.string().optional(),
      root_cause_outcome: z
        .enum(['found', 'changed', 'withdrawn', 'unchanged', 'unknown'])
        .optional(),
      skip_reason: skipReasonSchema.optional().describe('Why the round is not scored.'),
    }),
    handler: async () => ({ output: skipClassification('no_round') }),
  });

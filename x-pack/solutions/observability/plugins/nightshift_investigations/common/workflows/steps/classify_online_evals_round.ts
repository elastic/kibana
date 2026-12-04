/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';

export const classifyOnlineEvalsRoundStepInputSchema = lazySchema(() =>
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

export const classifyOnlineEvalsRoundStepSkipReasonSchema = lazySchema(() =>
  z.enum([
    'evals_unavailable',
    'paused',
    'no_round',
    'follow_up_not_scored',
    'classification_failed',
  ])
);

export const classifyOnlineEvalsRoundStepOutputSchema = lazySchema(() =>
  z.object({
    should_score: z.boolean().describe('Whether to start the scoring workflow for this round.'),
    round_kind: z
      .enum(['initial', 'follow_up', 'alert_recovery'])
      .optional()
      .describe('What kind of round this run created.'),
    round_id: z.string().optional().describe('The round this run created.'),
    root_cause_outcome: z
      .enum(['found', 'changed', 'withdrawn', 'unchanged', 'unknown'])
      .optional()
      .describe(
        "What the round did to the confirmed root cause, from the findings recorder's hypotheses before and after it. `unknown` when they can't be compared."
      ),
    skip_reason: classifyOnlineEvalsRoundStepSkipReasonSchema
      .optional()
      .describe('Why the round is not scored.'),
  })
);

export const classifyOnlineEvalsRoundStepCommonDefinition: CommonStepDefinition<
  typeof classifyOnlineEvalsRoundStepInputSchema,
  typeof classifyOnlineEvalsRoundStepOutputSchema
> = {
  id: 'nightshift.onlineEvals.classifyRound',
  label: 'Classify an Investigation Round for Online Evals',
  category: StepCategory.Ai,
  description:
    'Decides whether the round this investigation run created has anything to score: an initial round, or an alert recovery. Makes no LLM call, and never fails: a failure is reported as telemetry and the round is not scored.',
  exposure: 'managed_only',
  inputSchema: classifyOnlineEvalsRoundStepInputSchema,
  outputSchema: classifyOnlineEvalsRoundStepOutputSchema,
};

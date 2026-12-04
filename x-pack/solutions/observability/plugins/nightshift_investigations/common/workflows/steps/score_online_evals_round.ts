/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';

/**
 * The most evaluators one evaluation takes. The evals plugin grades four at a time, so a larger
 * set does not raise the number of concurrent judge calls.
 */
export const MAX_ONLINE_EVALS_EVALUATORS = 5;

const isDate = (value: string) => !Number.isNaN(Date.parse(value));

export const scoreOnlineEvalsRoundStepInputSchema = lazySchema(() =>
  z.object({
    investigation_id: z
      .string()
      .min(1)
      .max(1024)
      .describe('The investigation the round belongs to.'),
    round_id: z.string().min(1).max(1024).describe('The round to score, from `classifyRound`.'),
    round_kind: z
      .enum(['initial', 'follow_up', 'alert_recovery'])
      .describe('What kind of round it is, from `classifyRound`.'),
    graded_report: z
      .enum(['first_round', 'pre_recovery', 'current'])
      .describe(
        "Which report the judges grade: `first_round` is the investigation's first round, `current` the round being scored (a recovery round's own analysis). `pre_recovery`, the report just before an alert recovery, isn't supported yet."
      ),
    evaluator_set: z
      .string()
      .min(1)
      .max(100)
      .describe('Name of the evaluator set, such as `reference_free`, for dashboards.'),
    evaluators: z
      .array(
        z.object({
          name: z.string().min(1).max(256),
          version: z.string().max(64).optional(),
        })
      )
      .min(1)
      .max(MAX_ONLINE_EVALS_EVALUATORS)
      .describe('The evaluators to run.'),
    investigation_started_at: z
      .string()
      .max(100)
      .refine(isDate, 'Must be a date')
      .describe('When the scored investigation run started.'),
    investigation_ended_at: z
      .string()
      .max(100)
      .refine(isDate, 'Must be a date')
      .optional()
      .describe(
        'When the scored investigation run ended, set by the investigation workflow when it hands off to scoring.'
      ),
    investigation_execution_id: z
      .string()
      .max(1024)
      .optional()
      .describe('The investigation workflow run that was scored.'),
    entry_point: z
      .enum(['start_api', 'automation', 'slack', 'alert_recovery'])
      .optional()
      .describe('How the scored run started.'),
    alert_rule_type: z
      .string()
      .max(256)
      .optional()
      .describe('Rule type of the alert that was investigated.'),
  })
);

export const scoreOnlineEvalsRoundStepSkipReasonSchema = lazySchema(() =>
  z.enum(['evals_unavailable', 'paused', 'scoring_failed'])
);

export const scoreOnlineEvalsRoundStepOutputSchema = lazySchema(() =>
  z.object({
    scored: z.boolean().describe('Whether a score event was sent.'),
    evaluator_count: z.number().optional().describe('Evaluators the event reports.'),
    failed_count: z.number().optional().describe('Evaluators that failed.'),
    skipped_count: z.number().optional().describe("Evaluators the round didn't have evidence for."),
    skip_reason: scoreOnlineEvalsRoundStepSkipReasonSchema
      .optional()
      .describe('Why nothing was scored.'),
  })
);

export const scoreOnlineEvalsRoundStepCommonDefinition: CommonStepDefinition<
  typeof scoreOnlineEvalsRoundStepInputSchema,
  typeof scoreOnlineEvalsRoundStepOutputSchema
> = {
  id: 'nightshift.onlineEvals.score',
  label: 'Score an Investigation Round for Online Evals',
  category: StepCategory.Ai,
  description:
    'Runs judges on one investigation round and sends the scores as a telemetry event. Never fails: judge failures are reported in the score event, and a round that cannot be read, or any other failure, as a step failure event.',
  exposure: 'managed_only',
  inputSchema: scoreOnlineEvalsRoundStepInputSchema,
  outputSchema: scoreOnlineEvalsRoundStepOutputSchema,
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { z, lazySchema } from '@kbn/zod/v4';

/** POC, AlertZero memory demo (AlertZero's optimizer). Not product code. */
export const POC_PLAN_LEARNED_KNOWLEDGE_ADJUSTMENTS_STEP_ID =
  'alertzero.poc.planLearnedKnowledgeAdjustments' as const;

/** The attributes the optimizer owns on a learned item. Dreaming does not set them. */
export const OPTIMIZER_ATTRIBUTES = {
  trust: 'alertzero.trust',
  trustDecisions: 'alertzero.trust_decisions',
  trustApprovals: 'alertzero.trust_approvals',
  contested: 'alertzero.contested',
  contestedByAlerts: 'alertzero.contested_by_alerts',
  needsReview: 'alertzero.needs_review',
} as const;

const referenceSchema = lazySchema(() =>
  z.object({
    uri: z.string(),
    relation: z.string().optional(),
    description: z.string().optional(),
  })
);

const inputSchema = lazySchema(() =>
  z.object({
    ai_index_id: z
      .string()
      .trim()
      .min(1)
      .max(256)
      .describe('The AI index whose learned items to adjust from what Alert Triage knows.'),
  })
);

const outputSchema = lazySchema(() =>
  z.object({
    updates: z
      .array(
        z.object({
          ki_id: z.string(),
          attributes: z.record(z.string(), z.union([z.string(), z.boolean(), z.array(z.string())])),
          references: z.array(referenceSchema),
          expires_at: z.string().nullable(),
          reasons: z.array(z.string()),
        })
      )
      .describe('Items whose optimizer attributes, references or expiry change.'),
    deletes: z
      .array(z.object({ ki_id: z.string(), reason: z.string() }))
      .describe('Items learned only from revoked decisions, to retract.'),
    unchanged: z.number(),
    summary: z.string(),
  })
);

export const pocPlanLearnedKnowledgeAdjustmentsStepCommonDefinition: CommonStepDefinition<
  typeof inputSchema,
  typeof outputSchema
> = {
  id: POC_PLAN_LEARNED_KNOWLEDGE_ADJUSTMENTS_STEP_ID,
  label: 'Plan adjustments to learned knowledge (POC)',
  description:
    "Reads an AI index's learned items and the Alert Triage decisions and verdicts behind them, and plans trust, contested, expiry and retraction changes for Context Engine's KI steps to apply.",
  category: StepCategory.KibanaSecurity,
  stability: 'tech_preview',
  exposure: 'internal',
  inputSchema,
  outputSchema,
};

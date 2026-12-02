/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { z, lazySchema } from '@kbn/zod/v4';

/** POC, shared-memory capture probe. Not product code. */
export const POC_REMEMBER_TRIAGE_DECISIONS_STEP_ID =
  'alertzero.poc.rememberTriageDecisions' as const;
export const POC_FORGET_TRIAGE_DECISION_MEMORY_STEP_ID =
  'alertzero.poc.forgetTriageDecisionMemory' as const;

const idSchema = lazySchema(() => z.string().trim().min(1).max(512));

export const REMEMBER_TRIAGE_DECISION_SKIP_REASONS = [
  'not_found',
  'not_an_approval',
  'not_active',
  'no_alerts',
  'failed',
] as const;

const rememberInputSchema = lazySchema(() =>
  z.object({
    decision_ids: z
      .array(idSchema)
      .min(1)
      .max(20)
      .describe('The approved decisions the closure review just stored.'),
    ai_index_ids: z
      .array(idSchema)
      .min(1)
      .max(10)
      .describe('The AI indices whose dreaming learns from the memory.'),
  })
);

const rememberOutputSchema = lazySchema(() =>
  z.object({
    memories: z
      .array(
        z.object({
          decision_id: z.string(),
          memory_id: z.string(),
          revised: z.boolean().describe('The decision already had a live memory, now revised.'),
        })
      )
      .describe(
        'One memory per decision. Written in the background: the id is not proof it exists.'
      ),
    skipped: z.array(
      z.object({
        decision_id: z.string(),
        reason: z.enum(REMEMBER_TRIAGE_DECISION_SKIP_REASONS),
        message: z.string().optional(),
      })
    ),
  })
);

export const pocRememberTriageDecisionsStepCommonDefinition: CommonStepDefinition<
  typeof rememberInputSchema,
  typeof rememberOutputSchema
> = {
  id: POC_REMEMBER_TRIAGE_DECISIONS_STEP_ID,
  label: 'Remember triage decisions (POC)',
  description:
    "Writes one Context Engine session memory per approved triage decision, as the workflow's own identity, and records the memory id on the decision.",
  category: StepCategory.KibanaSecurity,
  stability: 'tech_preview',
  exposure: 'internal',
  inputSchema: rememberInputSchema,
  outputSchema: rememberOutputSchema,
};

export const FORGET_TRIAGE_DECISION_MEMORY_OUTCOMES = [
  'forgotten',
  'already_forgotten',
  'not_found',
  'no_memory',
  'denied',
  'failed',
] as const;

const forgetInputSchema = lazySchema(() =>
  z.object({
    decision_id: idSchema.describe('The decision that was revoked.'),
  })
);

const forgetOutputSchema = lazySchema(() =>
  z.object({
    outcome: z.enum(FORGET_TRIAGE_DECISION_MEMORY_OUTCOMES),
    memory_id: z.string().optional(),
    message: z.string().optional(),
  })
);

export const pocForgetTriageDecisionMemoryStepCommonDefinition: CommonStepDefinition<
  typeof forgetInputSchema,
  typeof forgetOutputSchema
> = {
  id: POC_FORGET_TRIAGE_DECISION_MEMORY_STEP_ID,
  label: 'Forget a triage decision memory (POC)',
  description:
    'Forgets the Context Engine session memory recorded on a revoked triage decision, so the knowledge learned from it can be retracted.',
  category: StepCategory.KibanaSecurity,
  stability: 'tech_preview',
  exposure: 'internal',
  inputSchema: forgetInputSchema,
  outputSchema: forgetOutputSchema,
};

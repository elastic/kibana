/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { z, lazySchema } from '@kbn/zod/v4';

/**
 * POC, shared-memory investigation-approach probe. Not product code. Copied on purpose from the
 * AlertZero memory demo branch (`dd582256cbfa`), not merged.
 */
export const POC_ASK_USER_STEP_ID = 'alertzero.poc.askUser' as const;
export const POC_FOLLOW_INVESTIGATION_APPROACH_STEP_ID =
  'alertzero.poc.followInvestigationApproach' as const;
/** POC, AlertZero memory demo: the input of the demo's own learning step. */
export const POC_COLLECT_CLOSED_INVESTIGATIONS_STEP_ID =
  'alertzero.poc.collectClosedInvestigations' as const;

/** Alert tag: the user an alert is about was asked whether the activity was theirs. */
export const POC_ASKED_USER_TAG = 'az:poc_asked_user';
/** Alert tag: the user confirmed the activity was theirs. */
export const POC_USER_CONFIRMED_TAG = 'az:poc_user_confirmed';

/** The `first_step` attribute of a learned approach that asks the user before classifying. */
export const APPROACH_FIRST_STEP_ASK_USER = 'ask_user';

const idSchema = lazySchema(() => z.string().trim().min(1).max(512));

const askedUserSchema = lazySchema(() =>
  z.object({
    alert_id: z.string(),
    user_name: z.string(),
    question: z.string(),
    reply: z.string(),
    reply_is_constructed: z
      .boolean()
      .describe('True: no AlertZero Worker contacts users today, so the reply is constructed.'),
  })
);

const askUserInputSchema = lazySchema(() =>
  z.object({
    alert_ids: z.array(idSchema).min(1).max(100).describe('The alerts whose users to ask.'),
  })
);

const askUserOutputSchema = lazySchema(() =>
  z.object({
    asked: z.array(askedUserSchema),
    not_asked: z
      .array(z.object({ alert_id: z.string(), reason: z.string() }))
      .describe('Alerts that were not found or name no user.'),
  })
);

export const pocAskUserStepCommonDefinition: CommonStepDefinition<
  typeof askUserInputSchema,
  typeof askUserOutputSchema
> = {
  id: POC_ASK_USER_STEP_ID,
  label: 'Ask the user (POC)',
  description:
    'Asks the user an alert is about whether the activity was theirs. The reply is constructed: no Worker contacts users today.',
  category: StepCategory.KibanaSecurity,
  stability: 'tech_preview',
  exposure: 'internal',
  inputSchema: askUserInputSchema,
  outputSchema: askUserOutputSchema,
};

const approachSchema = lazySchema(() =>
  z.object({
    id: z.string(),
    ai_index_id: z.string(),
    first_step: z.string(),
    content: z.string(),
    attributes: z.record(z.string(), z.unknown()),
  })
);

const followInputSchema = lazySchema(() =>
  z.object({
    rule_id: idSchema.describe('The detection rule every alert of the batch belongs to.'),
    rule_name: z.string().max(1024).describe('Its name, used in the recall query.'),
    alert_ids: z.array(idSchema).min(1).max(100).describe('The alerts of the batch.'),
    ai_index_ids: z
      .array(idSchema)
      .min(1)
      .max(10)
      .describe(
        'The AI indices that hold learned investigation approaches, in order of preference: the approach followed comes from the first that holds one for the rule.'
      ),
  })
);

const followOutputSchema = lazySchema(() =>
  z.object({
    approach: approachSchema
      .nullable()
      .describe('The learned approach followed for this rule, or null when there is none.'),
    found: z
      .array(z.object({ id: z.string(), ai_index_id: z.string(), first_step: z.string() }))
      .describe('Every approach recalled for this rule, in order of preference.'),
    asked: z.array(askedUserSchema).describe('The users asked because of the approach.'),
    asked_alert_ids: z.array(z.string()),
    context_text: z
      .string()
      .describe('The approach and what the steps found, as items for the model prompt.'),
  })
);

export const pocFollowInvestigationApproachStepCommonDefinition: CommonStepDefinition<
  typeof followInputSchema,
  typeof followOutputSchema
> = {
  id: POC_FOLLOW_INVESTIGATION_APPROACH_STEP_ID,
  label: 'Follow a learned investigation approach (POC)',
  description:
    "Recalls a learned investigation approach for the batch's rule as the workflow's own identity and, when it says to ask the user first, asks before the alerts are classified.",
  category: StepCategory.KibanaSecurity,
  stability: 'tech_preview',
  exposure: 'internal',
  inputSchema: followInputSchema,
  outputSchema: followOutputSchema,
};
const collectInputSchema = lazySchema(() =>
  z.object({
    rule_id: idSchema.describe('The detection rule whose closed investigations to read.'),
    max_investigations: z.number().int().min(1).max(50).default(20),
  })
);

const collectOutputSchema = lazySchema(() =>
  z.object({
    rule_name: z.string(),
    count: z.number(),
    investigations: z.array(
      z.object({
        alert_id: z.string(),
        user_name: z.string(),
        summary: z.string(),
        steps: z.array(z.string()),
        outcome: z.string(),
      })
    ),
    text: z.string().describe('The investigations as one block for a model prompt.'),
    references: z
      .array(z.object({ uri: z.string(), relation: z.string(), description: z.string() }))
      .describe('One derived_from reference per investigation, for the learned item.'),
  })
);

export const pocCollectClosedInvestigationsStepCommonDefinition: CommonStepDefinition<
  typeof collectInputSchema,
  typeof collectOutputSchema
> = {
  id: POC_COLLECT_CLOSED_INVESTIGATIONS_STEP_ID,
  label: 'Collect closed investigations (POC)',
  description:
    "Reads the closed alerts of one rule whose investigation asked the user, with the steps taken and the outcome, for a learning step's model call.",
  category: StepCategory.KibanaSecurity,
  stability: 'tech_preview',
  exposure: 'internal',
  inputSchema: collectInputSchema,
  outputSchema: collectOutputSchema,
};

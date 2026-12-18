/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { proposalDecisionSchema } from '@kbn/proposals-common';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { z, lazySchema } from '@kbn/zod/v4';

export const MAX_RECALLED_DECISION_CHARS = 6000;
export const MAX_PROPOSAL_DECISION_SUBJECT_CHARS = 1024;
export const REMEMBER_PROPOSAL_DECISION_STEP_ID = 'alertzero.rememberProposalDecision';
export const RECALL_PROPOSAL_DECISIONS_STEP_ID = 'alertzero.recallProposalDecisions';

const rememberInput = lazySchema(() => z.strictObject({ proposalId: z.string().min(1).max(256) }));
const rememberOutput = lazySchema(() => z.object({ queued: z.boolean() }));
const recallInput = lazySchema(() =>
  z.strictObject({
    subject: z.string().trim().min(1).max(MAX_PROPOSAL_DECISION_SUBJECT_CHARS),
    sessionId: z.string().min(1).max(256).optional(),
    decision: proposalDecisionSchema.optional(),
    actionWorkflowId: z.string().min(1).max(256).optional(),
  })
);
const recallOutput = lazySchema(() =>
  z.object({ text: z.string().max(MAX_RECALLED_DECISION_CHARS) })
);

export const rememberProposalDecisionStepCommonDefinition: CommonStepDefinition<
  typeof rememberInput,
  typeof rememberOutput
> = {
  id: REMEMBER_PROPOSAL_DECISION_STEP_ID,
  label: i18n.translate('xpack.alertzero.workflows.steps.rememberProposalDecision.label', {
    defaultMessage: 'Remember an AlertZero proposal decision',
  }),
  description: i18n.translate(
    'xpack.alertzero.workflows.steps.rememberProposalDecision.description',
    { defaultMessage: 'Record a manual decision in the proposing Worker’s session memory.' }
  ),
  category: StepCategory.KibanaSecurity,
  stability: 'tech_preview',
  exposure: 'internal',
  inputSchema: rememberInput,
  outputSchema: rememberOutput,
};

export const recallProposalDecisionsStepCommonDefinition: CommonStepDefinition<
  typeof recallInput,
  typeof recallOutput
> = {
  id: RECALL_PROPOSAL_DECISIONS_STEP_ID,
  label: i18n.translate('xpack.alertzero.workflows.steps.recallProposalDecisions.label', {
    defaultMessage: 'Recall AlertZero proposal decisions',
  }),
  description: i18n.translate(
    'xpack.alertzero.workflows.steps.recallProposalDecisions.description',
    { defaultMessage: 'Recall the Worker’s own decisions about a subject for use in a prompt.' }
  ),
  category: StepCategory.KibanaSecurity,
  stability: 'tech_preview',
  exposure: 'internal',
  inputSchema: recallInput,
  outputSchema: recallOutput,
};

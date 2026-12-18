/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { z, lazySchema } from '@kbn/zod/v4';

export const MAX_RECALLED_DECISION_CHARS = 6000;

const rememberInput = lazySchema(() => z.object({ proposalId: z.string().min(1).max(256) }));
const rememberOutput = lazySchema(() => z.object({ queued: z.boolean() }));
const recallInput = lazySchema(() =>
  z.object({
    subject: z.string().trim().min(1).max(1024),
    sessionId: z.string().min(1).max(256).optional(),
  })
);
const recallOutput = lazySchema(() =>
  z.object({ text: z.string().max(MAX_RECALLED_DECISION_CHARS) })
);

export const rememberProposalDecisionStep: CommonStepDefinition<
  typeof rememberInput,
  typeof rememberOutput
> = {
  id: 'alertzero.rememberProposalDecision',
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

export const recallProposalDecisionsStep: CommonStepDefinition<
  typeof recallInput,
  typeof recallOutput
> = {
  id: 'alertzero.recallProposalDecisions',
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

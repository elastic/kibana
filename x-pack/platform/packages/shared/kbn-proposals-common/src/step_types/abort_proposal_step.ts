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
import { proposalStatusSchema } from '../proposal';
import { optionalStepInput } from './optional_step_input';

export const AbortProposalStepId = 'proposals.abortProposal' as const;

export const abortProposalStepInputSchema = lazySchema(() =>
  z.object({
    proposalId: z.string().describe('Pending proposal to abort.'),
    rationale: optionalStepInput(z.string()).describe(
      'Why the proposal can no longer be applied, shown to the analyst.'
    ),
  })
);

export const abortProposalStepOutputSchema = lazySchema(() =>
  z.object({
    proposalId: z.string(),
    status: proposalStatusSchema,
  })
);

export const abortProposalStepCommonDefinition: CommonStepDefinition<
  typeof abortProposalStepInputSchema,
  typeof abortProposalStepOutputSchema
> = {
  id: AbortProposalStepId,
  label: i18n.translate('xpack.proposals.steps.abortProposal.label', {
    defaultMessage: 'Abort proposal',
  }),
  description: i18n.translate('xpack.proposals.steps.abortProposal.description', {
    defaultMessage: 'Aborts a pending proposal and cancels the gate waiting on it.',
  }),
  category: StepCategory.Kibana,
  stability: 'beta',
  exposure: 'internal',
  inputSchema: abortProposalStepInputSchema,
  outputSchema: abortProposalStepOutputSchema,
  documentation: {
    details: i18n.translate('xpack.proposals.steps.abortProposal.documentation.details', {
      defaultMessage:
        'For a workflow that finds a pending proposal can no longer be applied, such as a Worker whose target changed after it proposed. Settles the proposal as aborted with the rationale, then cancels the gate execution parked on it, so the workflow that raised it stops waiting. Refuses a proposal that is decided, settled, being decided, or past its deadline. Requires manage_proposals.',
    }),
    examples: [
      `- name: abort_stale_proposal
  type: proposals.abortProposal
  with:
    proposalId: "{{ foreach.item.id }}"
    rationale: "The rule was deleted after this proposal was created."`,
    ],
  },
};

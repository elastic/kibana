/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { isTodoProposal, MAX_TITLE_LENGTH, type Proposal } from './proposal';

/**
 * Conversation event written when a proposal in that conversation is decided, so the people
 * reading it and the agent continuing it can see when, and by whom, an action was taken.
 */
export const PROPOSAL_DECIDED_EVENT_TYPE = 'platform.proposal_decided' as const;

/**
 * What happened to the proposal:
 * - `applied`: a to-do was marked as applied
 * - `approved`: a proposal that runs an action was approved
 * - `declined`: the proposal was declined
 * - `reopened`: a to-do marked as applied was marked as not applied
 */
export const proposalDecisionOutcomeSchema = lazySchema(() =>
  z.enum(['applied', 'approved', 'declined', 'reopened'])
);
export type ProposalDecisionOutcome = z.infer<typeof proposalDecisionOutcomeSchema>;

const MAX_ID_LENGTH = 256;

/**
 * Only what the conversation already shows: the proposal's card carries its id and title. Who
 * decided and why stay on the proposal, behind its read privilege, and are read from it, checked
 * against `outcome`, wherever the entry is shown. Anyone who can write to the conversation can
 * add an event of this type, so nothing here is trusted on its own.
 */
export const proposalDecidedEventSchema = lazySchema(() =>
  z.object({
    proposalId: z.string().max(MAX_ID_LENGTH),
    title: z.string().max(MAX_TITLE_LENGTH),
    outcome: proposalDecisionOutcomeSchema,
  })
);
export type ProposalDecidedEventData = z.infer<typeof proposalDecidedEventSchema>;

/** The outcome a decision on this proposal records. */
export const getProposalDecisionOutcome = (
  proposal: Pick<Proposal, 'category' | 'decision'>
): ProposalDecisionOutcome | undefined => {
  if (proposal.decision === 'dismissed') {
    return 'declined';
  }
  if (proposal.decision === 'approved') {
    return isTodoProposal(proposal) ? 'applied' : 'approved';
  }
  return undefined;
};

/**
 * Whether the proposal's record shows the decision an entry claims. A reopened to-do keeps its
 * approval and points at the proposal that re-offers it.
 */
export const matchesProposalDecision = (
  outcome: ProposalDecisionOutcome,
  proposal: Pick<Proposal, 'category' | 'decision' | 'supersededBy'>
): boolean => {
  if (outcome === 'reopened') {
    return (
      isTodoProposal(proposal) &&
      proposal.decision === 'approved' &&
      proposal.supersededBy !== undefined
    );
  }
  return getProposalDecisionOutcome(proposal) === outcome;
};

/** Builds the payload of a {@link PROPOSAL_DECIDED_EVENT_TYPE} event from a proposal. */
export const toProposalDecidedEventData = (
  { id, title }: Pick<Proposal, 'id' | 'title'>,
  outcome: ProposalDecisionOutcome
): ProposalDecidedEventData => ({ proposalId: id, title, outcome });

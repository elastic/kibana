/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import {
  dismissReasonSchema,
  isTodoProposal,
  MAX_RATIONALE_LENGTH,
  MAX_TITLE_LENGTH,
  proposalUserSchema,
  type Proposal,
} from './proposal';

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

export const proposalDecidedEventSchema = lazySchema(() =>
  z.object({
    proposalId: z.string().max(MAX_ID_LENGTH),
    title: z.string().max(MAX_TITLE_LENGTH),
    outcome: proposalDecisionOutcomeSchema,
    /**
     * Whether approving it runs an action. A proposal can carry none and still ask for approval,
     * and then nothing runs. Absent on entries written before the field existed.
     */
    runsAction: z.boolean().optional(),
    /** `auto` when the gate approved on its own, with nobody deciding. */
    decisionMode: z.enum(['manual', 'auto']).optional(),
    /**
     * Who decided. Stored rather than taken from the event's actor, because a decision a gate
     * workflow writes is attributed to the workflow's user, not the person who answered it.
     */
    decidedBy: proposalUserSchema
      .pick({ username: true, fullName: true, profileUid: true })
      .optional(),
    dismissReason: dismissReasonSchema.optional(),
    rationale: z.string().max(MAX_RATIONALE_LENGTH).optional(),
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

/** Builds the payload of a {@link PROPOSAL_DECIDED_EVENT_TYPE} event from a proposal. */
export const toProposalDecidedEventData = (
  proposal: Pick<
    Proposal,
    | 'id'
    | 'title'
    | 'actionWorkflowId'
    | 'decisionMode'
    | 'decidedBy'
    | 'dismissReason'
    | 'rationale'
  >,
  outcome: ProposalDecisionOutcome
): ProposalDecidedEventData => {
  const { id, title, actionWorkflowId, decisionMode, decidedBy, dismissReason, rationale } =
    proposal;
  const isDecline = outcome === 'declined';
  return {
    proposalId: id,
    title,
    outcome,
    runsAction: Boolean(actionWorkflowId),
    ...(decisionMode && { decisionMode }),
    ...(decidedBy && {
      decidedBy: {
        username: decidedBy.username,
        fullName: decidedBy.fullName,
        ...(decidedBy.profileUid && { profileUid: decidedBy.profileUid }),
      },
    }),
    ...(isDecline && dismissReason && { dismissReason }),
    ...(isDecline && rationale && { rationale }),
  };
};

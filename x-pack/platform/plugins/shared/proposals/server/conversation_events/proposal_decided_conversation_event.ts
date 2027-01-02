/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { ConversationEventTypeDefinition } from '@kbn/agent-builder-server';
import { getEventActorDisplayName, type EventActor } from '@kbn/agent-builder-common';
import {
  matchesProposalDecision,
  PROPOSAL_DECIDED_EVENT_TYPE,
  proposalDecidedEventSchema,
  type DismissReason,
  type Proposal,
  type ProposalDecisionOutcome,
} from '@kbn/proposals-common';
import type { ProposalPrivilegesChecker } from '../services/check_proposal_privileges';
import type { ProposalsService } from '../services/proposals_service';

const DISMISS_REASON_TEXT: Record<DismissReason, string | undefined> = {
  no_reason: undefined,
  duplicate: 'it duplicates another action',
  false_positive: 'it addresses a false positive',
  handled_elsewhere: 'it is handled elsewhere',
  risk_accepted: 'the risk is accepted',
  other: 'other',
};

/** The decision as the proposal records it, which is what the agent is told. */
export type RecordedDecision = Pick<
  Proposal,
  'id' | 'title' | 'actionWorkflowId' | 'decisionMode' | 'decidedBy' | 'dismissReason' | 'rationale'
>;

/**
 * Quotes free text (a title the agent wrote, a rationale a user typed, a name from a user's
 * profile) as a JSON string, so a quote inside it cannot end the quoting and read as part of the
 * note.
 */
const quote = (text: string): string => JSON.stringify(text);

const deciderName = ({ decidedBy }: RecordedDecision, actor: EventActor): string =>
  decidedBy?.fullName || decidedBy?.username || getEventActorDisplayName(actor) || 'A user';

const declineDetails = ({ dismissReason, rationale }: RecordedDecision): string => {
  const reason = dismissReason ? DISMISS_REASON_TEXT[dismissReason] : undefined;
  const parts = [
    reason && `reason: ${reason}`,
    rationale && `rationale: ${quote(rationale)}`,
  ].filter(Boolean);
  return parts.length > 0 ? ` (${parts.join('; ')})` : '';
};

/**
 * The text the agent reads for a decision, telling it how to treat the action from then on. Built
 * from the proposal's own record, never from the event, which anyone in the conversation can add.
 * A reopen is attributed to the event's author: the record names who applied it, not who took the
 * mark back.
 */
export const formatProposalDecidedEvent = (
  outcome: ProposalDecisionOutcome,
  proposal: RecordedDecision,
  actor: EventActor
): string => {
  const action = `proposed action ${quote(proposal.title)} (proposal ${proposal.id})`;
  const who = `${quote(
    outcome === 'reopened'
      ? getEventActorDisplayName(actor) || 'A user'
      : deciderName(proposal, actor)
  )} (a human)`;

  switch (outcome) {
    case 'applied':
      return (
        `${who} marked ${action} as applied: they carried it out themselves. ` +
        'Treat it as done: do not propose it again, and look for its effect in what you check next.'
      );
    case 'approved': {
      const approved =
        proposal.decisionMode === 'auto'
          ? `The ${action} was approved automatically, with nobody deciding`
          : `${who} approved ${action}`;
      if (!proposal.actionWorkflowId) {
        return (
          `${approved}. It has no automated action, so nothing runs: a person carries it out. ` +
          'Treat it as approved, not as done, and do not propose it again.'
        );
      }
      return (
        `${approved}, so its action is now running. ` +
        "Read the proposal's attachment for whether it succeeded before relying on its effect, " +
        'and do not propose it again.'
      );
    }
    case 'declined':
      return (
        `${who} declined ${action}${declineDetails(proposal)}. ` +
        'Do not propose it again unless new findings give a reason to, and then say what changed.'
      );
    case 'reopened':
      return (
        `${who} marked ${action} as not applied: it has not been carried out after all. ` +
        'A new pending proposal replaces it, so do not treat the action as done.'
      );
  }
};

/** What the agent reads when the entry cannot be backed by the proposal it names. */
export const UNVERIFIED_DECISION_TEXT =
  'A decision on a proposed action was recorded here, but its details are not available. ' +
  'Rely on the proposal attachments for what was decided.';

export interface ProposalDecidedEventTypeDeps {
  getProposalsService: () => ProposalsService;
  privileges: ProposalPrivilegesChecker;
  logger: Logger;
}

/**
 * A decision on a proposed action, written to the proposal's conversation when it is made, so the
 * people reading the conversation and the agent continuing it know when, and by whom, it was taken.
 *
 * The agent's text goes through the same read check as the proposal's own attachment, and is built
 * from the proposal's record only when that record shows the decision the event claims.
 */
export const createProposalDecidedConversationEventType = ({
  getProposalsService,
  privileges,
  logger,
}: ProposalDecidedEventTypeDeps): ConversationEventTypeDefinition<
  typeof PROPOSAL_DECIDED_EVENT_TYPE,
  typeof proposalDecidedEventSchema
> => ({
  type: PROPOSAL_DECIDED_EVENT_TYPE,
  payloadSchema: proposalDecidedEventSchema,
  format: async ({ data, actor }, { request, spaceId }) => {
    try {
      // The service reads as the internal user, so the caller's own privilege is checked here,
      // as the proposal attachment's formatter does.
      await privileges.assertCanRead(request);
      const proposal = await getProposalsService().get(data.proposalId, spaceId, request);
      if (!matchesProposalDecision(data.outcome, proposal)) {
        logger.debug(
          `Decision entry for proposal ${data.proposalId} claims ${data.outcome}, which its record does not show`
        );
        return { type: 'text', value: UNVERIFIED_DECISION_TEXT };
      }
      return { type: 'text', value: formatProposalDecidedEvent(data.outcome, proposal, actor) };
    } catch (error) {
      logger.debug(`Could not read proposal ${data.proposalId} for its decision entry: ${error}`);
      // Same text whether the proposal is missing or off-limits, so the entry cannot probe for ids.
      return { type: 'text', value: UNVERIFIED_DECISION_TEXT };
    }
  },
});

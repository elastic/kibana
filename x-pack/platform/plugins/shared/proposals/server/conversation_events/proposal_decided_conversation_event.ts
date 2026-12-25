/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConversationEventTypeDefinition } from '@kbn/agent-builder-server';
import { getEventActorDisplayName, type EventActor } from '@kbn/agent-builder-common';
import {
  PROPOSAL_DECIDED_EVENT_TYPE,
  proposalDecidedEventSchema,
  type DismissReason,
  type ProposalDecidedEventData,
} from '@kbn/proposals-common';

const DISMISS_REASON_TEXT: Record<DismissReason, string | undefined> = {
  no_reason: undefined,
  duplicate: 'it duplicates another action',
  false_positive: 'it addresses a false positive',
  handled_elsewhere: 'it is handled elsewhere',
  risk_accepted: 'the risk is accepted',
  other: 'other',
};

/**
 * Quotes free text (a title the agent wrote, a rationale a user typed, a name from a user's
 * profile) as a JSON string, so a quote inside it cannot end the quoting and read as part of the
 * note.
 */
const quote = (text: string): string => JSON.stringify(text);

const deciderName = ({ decidedBy }: ProposalDecidedEventData, actor: EventActor): string =>
  decidedBy?.fullName || decidedBy?.username || getEventActorDisplayName(actor) || 'A user';

const declineDetails = ({ dismissReason, rationale }: ProposalDecidedEventData): string => {
  const reason = dismissReason ? DISMISS_REASON_TEXT[dismissReason] : undefined;
  const parts = [
    reason && `reason: ${reason}`,
    rationale && `rationale: ${quote(rationale)}`,
  ].filter(Boolean);
  return parts.length > 0 ? ` (${parts.join('; ')})` : '';
};

/** The text the agent reads for a decision, telling it how to treat the action from then on. */
export const formatProposalDecidedEvent = (
  data: ProposalDecidedEventData,
  actor: EventActor
): string => {
  const action = `proposed action ${quote(data.title)} (proposal ${data.proposalId})`;
  const who = `${quote(deciderName(data, actor))} (a human)`;

  switch (data.outcome) {
    case 'applied':
      return (
        `${who} marked ${action} as applied: they carried it out themselves. ` +
        'Treat it as done: do not propose it again, and look for its effect in what you check next.'
      );
    case 'approved': {
      const approved =
        data.decisionMode === 'auto'
          ? `The ${action} was approved automatically, with nobody deciding`
          : `${who} approved ${action}`;
      // Absent on entries written before the field existed; those keep the running wording.
      if (data.runsAction === false) {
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
        `${who} declined ${action}${declineDetails(data)}. ` +
        'Do not propose it again unless new findings give a reason to, and then say what changed.'
      );
    case 'reopened':
      return (
        `${who} marked ${action} as not applied: it has not been carried out after all. ` +
        'A new pending proposal replaces it, so do not treat the action as done.'
      );
  }
};

/**
 * A decision on a proposed action, written to the proposal's conversation when it is made, so the
 * people reading the conversation and the agent continuing it know when, and by whom, it was taken.
 */
export const proposalDecidedConversationEventType: ConversationEventTypeDefinition<
  typeof PROPOSAL_DECIDED_EVENT_TYPE,
  typeof proposalDecidedEventSchema
> = {
  type: PROPOSAL_DECIDED_EVENT_TYPE,
  payloadSchema: proposalDecidedEventSchema,
  format: ({ data, actor }) => ({ type: 'text', value: formatProposalDecidedEvent(data, actor) }),
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AnalyticsServiceSetup, AnalyticsServiceStart, Logger } from '@kbn/core/server';
import { dismissReasonSchema } from '@kbn/proposals-common';
import type {
  DismissReason,
  Proposal,
  ProposalConfidence,
  ProposalDecision,
  ProposalDecisionMode,
  ProposalGate,
  ProposalImpact,
  ProposalOrigin,
  ProposalStatus,
} from '@kbn/proposals-common';

export const PROPOSAL_DECIDED_EVENT_TYPE = 'proposals_proposal_decided';
export const PROPOSAL_REOPENED_EVENT_TYPE = 'proposals_proposal_reopened';
export const PROPOSAL_ABORTED_EVENT_TYPE = 'proposals_proposal_aborted';

interface ProposalDecidedEventProps {
  proposal_id: string;
  decision: ProposalDecision;
  decision_mode?: ProposalDecisionMode;
  status: ProposalStatus;
  gate?: ProposalGate;
  origin?: ProposalOrigin;
  conversation_id: string;
  confidence?: ProposalConfidence;
  impact?: ProposalImpact;
  dismiss_reason?: DismissReason;
  revision?: number;
}

interface ProposalReopenedEventProps {
  proposal_id: string;
  successor_id: string;
  origin?: ProposalOrigin;
  conversation_id: string;
  confidence?: ProposalConfidence;
  impact?: ProposalImpact;
}

interface ProposalAbortedEventProps {
  proposal_id: string;
  gate?: ProposalGate;
  origin?: ProposalOrigin;
  conversation_id: string;
  confidence?: ProposalConfidence;
  impact?: ProposalImpact;
  revision?: number;
}

/** Registers the proposals EBT event types. Call once, from the plugin's `setup`. */
export const registerProposalsEbtEvents = (analytics: AnalyticsServiceSetup): void => {
  analytics.registerEventType<ProposalAbortedEventProps>({
    eventType: PROPOSAL_ABORTED_EVENT_TYPE,
    schema: {
      proposal_id: {
        type: 'keyword',
        _meta: { description: 'Id of the proposal that was aborted before anyone decided it.' },
      },
      gate: {
        type: 'keyword',
        _meta: {
          description: 'Whether a gate workflow (workflow) or nothing (none) held the proposal.',
          optional: true,
        },
      },
      origin: {
        type: 'keyword',
        _meta: { description: 'Product that created the proposal.', optional: true },
      },
      conversation_id: {
        type: 'keyword',
        _meta: { description: 'Conversation the proposal was created in.' },
      },
      confidence: {
        type: 'keyword',
        _meta: { description: 'Confidence the proposer gave the proposal.', optional: true },
      },
      impact: {
        type: 'keyword',
        _meta: { description: 'Impact the proposer gave the proposal.', optional: true },
      },
      revision: {
        type: 'long',
        _meta: {
          description:
            'Position of the aborted proposal in its revision chain. The first proposal is 1.',
          optional: true,
        },
      },
    },
  });

  analytics.registerEventType<ProposalReopenedEventProps>({
    eventType: PROPOSAL_REOPENED_EVENT_TYPE,
    schema: {
      proposal_id: {
        type: 'keyword',
        _meta: { description: 'Id of the proposal that was marked as not applied.' },
      },
      successor_id: {
        type: 'keyword',
        _meta: { description: 'Id of the proposal that offers it again.' },
      },
      origin: {
        type: 'keyword',
        _meta: { description: 'Product that created the proposal.', optional: true },
      },
      conversation_id: {
        type: 'keyword',
        _meta: { description: 'Conversation the proposal was created in.' },
      },
      confidence: {
        type: 'keyword',
        _meta: { description: 'Confidence the proposer gave the proposal.', optional: true },
      },
      impact: {
        type: 'keyword',
        _meta: { description: 'Impact the proposer gave the proposal.', optional: true },
      },
    },
  });

  analytics.registerEventType<ProposalDecidedEventProps>({
    eventType: PROPOSAL_DECIDED_EVENT_TYPE,
    schema: {
      proposal_id: { type: 'keyword', _meta: { description: 'Id of the proposal.' } },
      decision: {
        type: 'keyword',
        _meta: { description: 'What was decided: approved or dismissed.' },
      },
      decision_mode: {
        type: 'keyword',
        _meta: {
          description: 'How it was decided: manual when someone answered, auto when nobody did.',
          optional: true,
        },
      },
      status: {
        type: 'keyword',
        _meta: { description: 'Status the proposal moved to with the decision.' },
      },
      gate: {
        type: 'keyword',
        _meta: {
          description: 'Whether a gate workflow (workflow) or nothing (none) held the proposal.',
          optional: true,
        },
      },
      origin: {
        type: 'keyword',
        _meta: {
          description: 'Product that created the proposal, for example alertzero or nightshift.',
          optional: true,
        },
      },
      conversation_id: {
        type: 'keyword',
        _meta: { description: 'Conversation the proposal was created in.' },
      },
      confidence: {
        type: 'keyword',
        _meta: { description: 'Confidence the proposer gave the proposal.', optional: true },
      },
      impact: {
        type: 'keyword',
        _meta: { description: 'Impact the proposer gave the proposal.', optional: true },
      },
      dismiss_reason: {
        type: 'keyword',
        _meta: {
          description: `Reason that the analyst picked from a fixed list to dismiss the proposal: ${dismissReasonSchema.options.join(
            ', '
          )}. Absent on an approval, and on a dismissal with no stored reason.`,
          optional: true,
        },
      },
      revision: {
        type: 'long',
        _meta: {
          description:
            'Position of the decided proposal in its revision chain. The first proposal is 1. A value above 1 can come from an edit in chat or from an automatic revision. Absent on proposals written before this field existed.',
          optional: true,
        },
      },
    },
  });
};

/**
 * Reports a decision the service has just written. The decision rationale and the free-form
 * category can carry text users have not agreed to share, and are never reported. Telemetry must
 * not fail a decision that already landed, so a throwing reporter is logged and swallowed.
 */
export const reportProposalDecided = (
  analytics: AnalyticsServiceStart,
  logger: Logger,
  proposal: Pick<
    Proposal,
    | 'id'
    | 'decision'
    | 'decisionMode'
    | 'status'
    | 'gate'
    | 'origin'
    | 'conversationId'
    | 'confidence'
    | 'impact'
    | 'dismissReason'
    | 'revision'
  >
): void => {
  if (proposal.decision === undefined) return;
  try {
    analytics.reportEvent<ProposalDecidedEventProps>(PROPOSAL_DECIDED_EVENT_TYPE, {
      proposal_id: proposal.id,
      decision: proposal.decision,
      decision_mode: proposal.decisionMode,
      status: proposal.status,
      gate: proposal.gate,
      origin: proposal.origin,
      conversation_id: proposal.conversationId,
      confidence: proposal.confidence,
      impact: proposal.impact,
      dismiss_reason: proposal.decision === 'dismissed' ? proposal.dismissReason : undefined,
      revision: proposal.revision,
    });
  } catch (error) {
    logger.debug(
      `Failed to report the proposal decision: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
};

/**
 * Reports a proposal the service has just aborted. The rationale can name rules and users, and
 * is never reported. Never throws, for the same reason as the decision.
 */
export const reportProposalAborted = (
  analytics: AnalyticsServiceStart,
  logger: Logger,
  proposal: Pick<
    Proposal,
    'id' | 'gate' | 'origin' | 'conversationId' | 'confidence' | 'impact' | 'revision'
  >
): void => {
  try {
    analytics.reportEvent<ProposalAbortedEventProps>(PROPOSAL_ABORTED_EVENT_TYPE, {
      proposal_id: proposal.id,
      gate: proposal.gate,
      origin: proposal.origin,
      conversation_id: proposal.conversationId,
      confidence: proposal.confidence,
      impact: proposal.impact,
      revision: proposal.revision,
    });
  } catch (error) {
    logger.debug(
      `Failed to report the proposal abort: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
};

/**
 * Reports that a to-do proposal marked as applied was marked as not applied again, after the
 * successor that re-offers it was linked. Never throws, for the same reason as the decision.
 */
export const reportProposalReopened = (
  analytics: AnalyticsServiceStart,
  logger: Logger,
  {
    proposal,
    successorId,
  }: {
    proposal: Pick<Proposal, 'id' | 'origin' | 'conversationId' | 'confidence' | 'impact'>;
    successorId: string;
  }
): void => {
  try {
    analytics.reportEvent<ProposalReopenedEventProps>(PROPOSAL_REOPENED_EVENT_TYPE, {
      proposal_id: proposal.id,
      successor_id: successorId,
      origin: proposal.origin,
      conversation_id: proposal.conversationId,
      confidence: proposal.confidence,
      impact: proposal.impact,
    });
  } catch (error) {
    logger.debug(
      `Failed to report the proposal reopen: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
};

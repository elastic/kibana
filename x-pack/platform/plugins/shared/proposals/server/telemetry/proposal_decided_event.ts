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
  ProposalImpact,
  ProposalOrigin,
  ProposalStatus,
} from '@kbn/proposals-common';

export const PROPOSAL_DECIDED_EVENT_TYPE = 'proposals_proposal_decided';

interface ProposalDecidedEventProps {
  proposal_id: string;
  decision: ProposalDecision;
  decision_mode?: ProposalDecisionMode;
  status: ProposalStatus;
  origin?: ProposalOrigin;
  conversation_id: string;
  confidence?: ProposalConfidence;
  impact?: ProposalImpact;
  dismiss_reason?: DismissReason;
  revision?: number;
}

/** Registers the proposals EBT event types. Call once, from the plugin's `setup`. */
export const registerProposalsEbtEvents = (analytics: AnalyticsServiceSetup): void => {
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

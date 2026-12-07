/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TrailOutcome } from '@kbn/alertzero-common';
import type { ProposalDecision, ProposalStatus } from '@kbn/proposals-common';

/**
 * Where each proposal status leaves the alerts of the proposal. Meanings come from the docs in
 * `@kbn/proposals-common` (`proposal.ts`): `no_action` is a human answer with nothing to execute,
 * `expired` is a deadline rather than a person, and `superseded` is replaced by a revision.
 */
const OUTCOME_BY_STATUS: Readonly<
  Record<ProposalStatus, (decision?: ProposalDecision) => TrailOutcome>
> = {
  pending: () => 'awaiting_decision',
  executing: () => 'awaiting_decision',
  succeeded: () => 'closed_as_false_positive',
  failed: () => 'action_failed',
  expired: () => 'expired',
  no_action: (decision) => (decision === 'dismissed' ? 'dismissed' : 'no_action'),
  // The reader resolves a proposal to its latest revision, so this is a defensive default.
  superseded: () => 'awaiting_decision',
};

export const isKnownProposalStatus = (status: string): status is ProposalStatus =>
  Object.prototype.hasOwnProperty.call(OUTCOME_BY_STATUS, status);

const isProposalDecision = (decision?: string): decision is ProposalDecision =>
  decision === 'approved' || decision === 'dismissed';

/**
 * Maps a proposal's status and decision to the outcome of its alerts. A status outside the enum
 * is not mapped to a guess: callers check `isKnownProposalStatus` first, and this falls back to
 * `awaiting_decision` only to stay total.
 */
export const proposalOutcome = ({
  status,
  decision,
}: {
  status: string;
  decision?: string;
}): TrailOutcome =>
  isKnownProposalStatus(status)
    ? OUTCOME_BY_STATUS[status](isProposalDecision(decision) ? decision : undefined)
    : 'awaiting_decision';

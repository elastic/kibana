/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { ProposalDecisionMode, ProposalDecisionOutcome } from '@kbn/proposals-common';

const LABELS = {
  applied: i18n.translate('xpack.proposals.decidedEvent.appliedLabel', {
    defaultMessage: 'Applied proposed action',
  }),
  approved: i18n.translate('xpack.proposals.decidedEvent.approvedLabel', {
    defaultMessage: 'Approved proposed action',
  }),
  autoApproved: i18n.translate('xpack.proposals.decidedEvent.autoApprovedLabel', {
    defaultMessage: 'Proposed action approved automatically',
  }),
  declined: i18n.translate('xpack.proposals.decidedEvent.declinedLabel', {
    defaultMessage: 'Declined proposed action',
  }),
  reopened: i18n.translate('xpack.proposals.decidedEvent.reopenedLabel', {
    defaultMessage: 'Marked proposed action as not applied',
  }),
};

/** What happened to the proposed action, as one line. */
export const getProposalDecisionLabel = ({
  outcome,
  decisionMode,
}: {
  outcome: ProposalDecisionOutcome;
  /** From the proposal's record: the entry itself does not carry it. */
  decisionMode?: ProposalDecisionMode;
}): string =>
  outcome === 'approved' && decisionMode === 'auto' ? LABELS.autoApproved : LABELS[outcome];

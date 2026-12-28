/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import {
  EuiLink,
  EuiLoadingSpinner,
  EuiModal,
  EuiModalBody,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  matchesProposalDecision,
  type ProposalDecidedEventData,
  type ProposalWithMetadata,
} from '@kbn/proposals-common';
import { formatDismissReason } from '@kbn/proposals-ui';
import { ProposalApprovalCard } from '../components/proposal_approval_card';
import { useProposal } from '../hooks/use_proposals_api';
import { getProposalDecisionLabel } from './decision_label';

export interface ProposalDecidedEventProps {
  data: ProposalDecidedEventData;
}

const UNREADABLE_LABEL = i18n.translate('xpack.proposals.decidedEvent.unreadableLabel', {
  defaultMessage: 'Decision on a proposed action',
});

const UNVERIFIED_TEXT = i18n.translate('xpack.proposals.decidedEvent.unverifiedText', {
  defaultMessage: "This entry doesn't match the proposed action's record.",
});

const getDeclineReason = ({
  dismissReason,
  rationale,
}: Pick<ProposalWithMetadata, 'dismissReason' | 'rationale'>): string | undefined => {
  if (!dismissReason) {
    return undefined;
  }
  // "Decline without a reason" says nothing once the decline is shown.
  if (dismissReason === 'no_reason' && !rationale?.trim()) {
    return undefined;
  }
  return formatDismissReason(dismissReason, rationale);
};

/**
 * The proposed action a decision was made on, read from the proposal itself: the entry carries
 * only what the conversation already shows, and anyone who can write to the conversation can add
 * one. What it claims is shown only when the proposal's record backs it, and the reason only to
 * someone who may read the proposal.
 */
export const ProposalDecidedEvent = ({ data }: ProposalDecidedEventProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const open = useCallback(() => setIsOpen(true), []);
  const close = useCallback(() => setIsOpen(false), []);
  const { data: proposal, isLoading, isError } = useProposal(data.proposalId);

  if (isLoading) {
    return <EuiLoadingSpinner size="s" />;
  }

  // Missing, or not readable by this user: the title is on the proposal's card already, but what
  // the entry claims cannot be checked.
  const readable = !isError && proposal !== undefined;
  if (readable && !matchesProposalDecision(data.outcome, proposal)) {
    return (
      <EuiText size="xs" color="subdued" data-test-subj="proposalDecidedEventUnverified">
        {UNVERIFIED_TEXT}
      </EuiText>
    );
  }

  const declineReason =
    readable && data.outcome === 'declined' ? getDeclineReason(proposal) : undefined;

  return (
    <>
      <EuiText size="xs" color="subdued" data-test-subj="proposalDecidedEventOutcome">
        {readable
          ? getProposalDecisionLabel({ outcome: data.outcome, decisionMode: proposal.decisionMode })
          : UNREADABLE_LABEL}
      </EuiText>
      <EuiSpacer size="xs" />
      <EuiText size="s" data-test-subj="proposalDecidedEvent">
        <p>
          <EuiLink onClick={open} data-test-subj="proposalDecidedEventTitle">
            {data.title}
          </EuiLink>
        </p>
        {declineReason && (
          <p data-test-subj="proposalDecidedEventReason">
            {i18n.translate('xpack.proposals.decidedEvent.declineReason', {
              defaultMessage: 'Reason: {reason}',
              values: { reason: declineReason },
            })}
          </p>
        )}
      </EuiText>
      {isOpen && (
        <EuiModal
          aria-label={data.title}
          onClose={close}
          data-test-subj="proposalDecidedEventModal"
        >
          <EuiModalBody>
            <ProposalApprovalCard proposalId={data.proposalId} />
          </EuiModalBody>
        </EuiModal>
      )}
    </>
  );
};

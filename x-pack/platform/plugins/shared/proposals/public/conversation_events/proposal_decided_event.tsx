/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import { EuiLink, EuiModal, EuiModalBody, EuiSpacer, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { EventActor } from '@kbn/agent-builder-common';
import type { ProposalDecidedEventData } from '@kbn/proposals-common';
import { formatDismissReason } from '@kbn/proposals-ui';
import { ProposalApprovalCard } from '../components/proposal_approval_card';
import { getProposalDecisionLabel } from './decision_label';

export interface ProposalDecidedEventProps {
  data: ProposalDecidedEventData;
  actor: EventActor;
}

/**
 * The person who decided, when it is not the event's author the timeline already names: a
 * decision a gate workflow writes is authored by the workflow's user, not the person who answered.
 */
const getOtherDecider = (
  { decidedBy }: ProposalDecidedEventData,
  actor: EventActor
): string | undefined => {
  if (!decidedBy) {
    return undefined;
  }
  const isActor = decidedBy.profileUid
    ? decidedBy.profileUid === actor.id
    : decidedBy.username === actor.username;
  return isActor ? undefined : decidedBy.fullName || decidedBy.username || undefined;
};

const getDeclineReason = ({
  outcome,
  dismissReason,
  rationale,
}: ProposalDecidedEventData): string | undefined => {
  if (outcome !== 'declined' || !dismissReason) {
    return undefined;
  }
  // "Decline without a reason" says nothing once the decline is shown.
  if (dismissReason === 'no_reason' && !rationale?.trim()) {
    return undefined;
  }
  return formatDismissReason(dismissReason, rationale);
};

/** The proposed action a decision was made on, opening the proposal as it stands now. */
export const ProposalDecidedEvent = ({ data, actor }: ProposalDecidedEventProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const open = useCallback(() => setIsOpen(true), []);
  const close = useCallback(() => setIsOpen(false), []);

  const otherDecider = getOtherDecider(data, actor);
  const declineReason = getDeclineReason(data);

  return (
    <>
      <EuiText size="xs" color="subdued" data-test-subj="proposalDecidedEventOutcome">
        {getProposalDecisionLabel(data)}
      </EuiText>
      <EuiSpacer size="xs" />
      <EuiText size="s" data-test-subj="proposalDecidedEvent">
        <p>
          <EuiLink onClick={open} data-test-subj="proposalDecidedEventTitle">
            {data.title}
          </EuiLink>
        </p>
        {otherDecider && (
          <p data-test-subj="proposalDecidedEventDecider">
            {i18n.translate('xpack.proposals.decidedEvent.decidedBy', {
              defaultMessage: 'Decided by {name}',
              values: { name: otherDecider },
            })}
          </p>
        )}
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

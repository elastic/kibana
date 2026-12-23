/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { lazy, Suspense } from 'react';
import { EuiLoadingSpinner } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type {
  ConversationEventHeaderData,
  ConversationEventUIDefinition,
} from '@kbn/agent-builder-browser';
import { PROPOSAL_DECIDED_EVENT_TYPE, type ProposalDecidedEventData } from '@kbn/proposals-common';

// The event renders the live proposal card when opened, which is too much to load with the plugin.
const LazyProposalDecidedEvent = lazy(() =>
  import('./proposal_decided_event').then(({ ProposalDecidedEvent }) => ({
    default: ProposalDecidedEvent,
  }))
);

const HEADER_LABELS = {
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

/** The header line the timeline shows beside the author and time. */
export const getProposalDecidedEventHeader = ({
  outcome,
  decisionMode,
}: ProposalDecidedEventData): ConversationEventHeaderData => {
  switch (outcome) {
    case 'applied':
      return {
        icon: 'checkCircle',
        iconTitle: HEADER_LABELS.applied,
        label: HEADER_LABELS.applied,
      };
    case 'approved': {
      const label = decisionMode === 'auto' ? HEADER_LABELS.autoApproved : HEADER_LABELS.approved;
      return { icon: 'checkCircle', iconTitle: label, label };
    }
    case 'declined':
      return {
        icon: 'crossCircle',
        iconTitle: HEADER_LABELS.declined,
        label: HEADER_LABELS.declined,
      };
    case 'reopened':
      return { icon: 'undo', iconTitle: HEADER_LABELS.reopened, label: HEADER_LABELS.reopened };
  }
};

export const proposalDecidedEventUiDefinition: ConversationEventUIDefinition<
  typeof PROPOSAL_DECIDED_EVENT_TYPE,
  ProposalDecidedEventData
> = {
  type: PROPOSAL_DECIDED_EVENT_TYPE,
  getHeader: ({ data }) => getProposalDecidedEventHeader(data),
  render: ({ data, actor }) => (
    <Suspense fallback={<EuiLoadingSpinner size="m" />}>
      <LazyProposalDecidedEvent data={data} actor={actor} />
    </Suspense>
  ),
};

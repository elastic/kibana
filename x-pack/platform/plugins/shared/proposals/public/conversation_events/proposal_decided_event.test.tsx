/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EventActorType, type EventActor } from '@kbn/agent-builder-common';
import {
  PROPOSAL_CATEGORY_TODO,
  type ProposalDecidedEventData,
  type ProposalWithMetadata,
} from '@kbn/proposals-common';
import { useProposal } from '../hooks/use_proposals_api';
import { ProposalDecidedEvent } from './proposal_decided_event';
import { getProposalDecidedEventHeader } from './proposal_decided_event_definition';
import { getProposalDecisionLabel } from './decision_label';

// The live card reads the proposal over HTTP; what it shows is covered by its own tests.
jest.mock('../components/proposal_approval_card', () => ({
  ProposalApprovalCard: ({ proposalId }: { proposalId: string }) => (
    <div data-test-subj="proposalApprovalCardStub">{proposalId}</div>
  ),
}));

jest.mock('../hooks/use_proposals_api', () => ({ useProposal: jest.fn() }));
const useProposalMock = useProposal as jest.Mock;

const nick: EventActor = {
  type: EventActorType.user,
  id: 'u_nick',
  username: 'nick',
  full_name: 'Nick C',
};

const applied: ProposalDecidedEventData = {
  proposalId: 'p1',
  title: 'Merge fix PR #1489',
  outcome: 'applied',
};

const recordWith = (overrides: Partial<ProposalWithMetadata>) => ({
  data: {
    id: 'p1',
    title: 'Merge fix PR #1489',
    category: PROPOSAL_CATEGORY_TODO,
    ...overrides,
  } as ProposalWithMetadata,
  isLoading: false,
  isError: false,
});

describe('ProposalDecidedEvent', () => {
  beforeEach(() => useProposalMock.mockReset());

  it('shows the decision the record backs, and opens the proposal from its title', () => {
    useProposalMock.mockReturnValue(recordWith({ decision: 'approved' }));

    render(<ProposalDecidedEvent data={applied} />);

    expect(useProposalMock).toHaveBeenCalledWith('p1');
    expect(screen.getByTestId('proposalDecidedEventOutcome')).toHaveTextContent(
      'Applied proposed action'
    );
    fireEvent.click(screen.getByText('Merge fix PR #1489'));
    expect(screen.getByTestId('proposalApprovalCardStub')).toHaveTextContent('p1');
  });

  it("shows the record's title, not the entry's, which anyone in the conversation can write", () => {
    useProposalMock.mockReturnValue(recordWith({ decision: 'approved' }));

    render(
      <ProposalDecidedEvent data={{ ...applied, title: 'Rolled back production database' }} />
    );

    expect(screen.getByTestId('proposalDecidedEventTitle')).toHaveTextContent('Merge fix PR #1489');
    expect(screen.queryByText('Rolled back production database')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('proposalDecidedEventTitle'));
    expect(screen.getByTestId('proposalDecidedEventModal')).toHaveAttribute(
      'aria-label',
      'Merge fix PR #1489'
    );
  });

  it("shows the decline's reason from the record, not from the entry", () => {
    useProposalMock.mockReturnValue(
      recordWith({
        decision: 'dismissed',
        dismissReason: 'handled_elsewhere',
        rationale: 'Rolled back by the payments team',
      })
    );

    render(<ProposalDecidedEvent data={{ ...applied, outcome: 'declined' }} />);

    expect(screen.getByTestId('proposalDecidedEventReason')).toHaveTextContent(
      'Reason: Handled elsewhere — Rolled back by the payments team'
    );
  });

  it('shows no reason for a decline without one', () => {
    useProposalMock.mockReturnValue(
      recordWith({ decision: 'dismissed', dismissReason: 'no_reason' })
    );

    render(<ProposalDecidedEvent data={{ ...applied, outcome: 'declined' }} />);

    expect(screen.queryByTestId('proposalDecidedEventReason')).not.toBeInTheDocument();
  });

  it("claims nothing for an entry the record doesn't back", () => {
    // Added through the public events API for a proposal nobody decided.
    useProposalMock.mockReturnValue(recordWith({ decision: undefined }));

    render(<ProposalDecidedEvent data={applied} />);

    expect(screen.getByTestId('proposalDecidedEventUnverified')).toBeInTheDocument();
    expect(screen.queryByTestId('proposalDecidedEventOutcome')).not.toBeInTheDocument();
    expect(screen.queryByText('Merge fix PR #1489')).not.toBeInTheDocument();
  });

  it('claims no outcome, title or reason to someone who may not read the proposal', () => {
    useProposalMock.mockReturnValue({ data: undefined, isLoading: false, isError: true });

    render(<ProposalDecidedEvent data={{ ...applied, outcome: 'declined' }} />);

    expect(screen.getByTestId('proposalDecidedEventOutcome')).toHaveTextContent(
      'Decision on a proposed action'
    );
    expect(screen.getByTestId('proposalDecidedEventTitle')).toHaveTextContent(
      'Open proposed action'
    );
    expect(screen.queryByText('Merge fix PR #1489')).not.toBeInTheDocument();
    expect(screen.queryByTestId('proposalDecidedEventReason')).not.toBeInTheDocument();
  });

  it('waits for the record before showing anything', () => {
    useProposalMock.mockReturnValue({ data: undefined, isLoading: true, isError: false });

    render(<ProposalDecidedEvent data={applied} />);

    expect(screen.queryByTestId('proposalDecidedEventOutcome')).not.toBeInTheDocument();
  });
});

describe('getProposalDecisionLabel', () => {
  it.each([
    [{ outcome: 'applied' }, 'Applied proposed action'],
    [{ outcome: 'approved', decisionMode: 'manual' }, 'Approved proposed action'],
    [{ outcome: 'approved', decisionMode: 'auto' }, 'Proposed action approved automatically'],
    [{ outcome: 'declined' }, 'Declined proposed action'],
    [{ outcome: 'reopened' }, 'Marked proposed action as not applied'],
  ] as const)('labels %o as "%s"', (input, label) => {
    expect(getProposalDecisionLabel(input)).toBe(label);
  });
});

describe('getProposalDecidedEventHeader', () => {
  it("shows the author's avatar, named for screen readers, and leaves what happened to the body", () => {
    const header = getProposalDecidedEventHeader(nick);

    expect(typeof header.icon).toBe('function');
    expect(header.iconTitle).toBe('Nick C');
    expect(header.label).toBeUndefined();
  });

  it('reuses the avatar for the same author, so it is not remounted', () => {
    expect(getProposalDecidedEventHeader(nick).icon).toBe(getProposalDecidedEventHeader(nick).icon);
  });
});

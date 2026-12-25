/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EventActorType, type EventActor } from '@kbn/agent-builder-common';
import type { ProposalDecidedEventData } from '@kbn/proposals-common';
import { ProposalDecidedEvent } from './proposal_decided_event';
import { getProposalDecidedEventHeader } from './proposal_decided_event_definition';
import { getProposalDecisionLabel } from './decision_label';

// The live card reads the proposal over HTTP; what it shows is covered by its own tests.
jest.mock('../components/proposal_approval_card', () => ({
  ProposalApprovalCard: ({ proposalId }: { proposalId: string }) => (
    <div data-test-subj="proposalApprovalCardStub">{proposalId}</div>
  ),
}));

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
  decisionMode: 'manual',
  decidedBy: { username: 'nick', fullName: 'Nick C', profileUid: 'u_nick' },
};

describe('ProposalDecidedEvent', () => {
  it('shows the proposed action and opens the proposal when its title is clicked', () => {
    render(<ProposalDecidedEvent data={applied} actor={nick} />);

    expect(screen.getByTestId('proposalDecidedEventOutcome')).toHaveTextContent(
      'Applied proposed action'
    );
    expect(screen.queryByTestId('proposalDecidedEventModal')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Merge fix PR #1489'));

    expect(screen.getByTestId('proposalDecidedEventModal')).toBeInTheDocument();
    expect(screen.getByTestId('proposalApprovalCardStub')).toHaveTextContent('p1');
  });

  it('does not repeat the decider when the timeline already names them', () => {
    render(<ProposalDecidedEvent data={applied} actor={nick} />);

    expect(screen.queryByTestId('proposalDecidedEventDecider')).not.toBeInTheDocument();
  });

  it('names the decider when a workflow wrote the decision', () => {
    const workflow: EventActor = { type: EventActorType.user, id: 'u_workflow', username: 'wf' };

    render(<ProposalDecidedEvent data={{ ...applied, outcome: 'approved' }} actor={workflow} />);

    expect(screen.getByTestId('proposalDecidedEventDecider')).toHaveTextContent(
      'Decided by Nick C'
    );
  });

  it('shows the reason and rationale of a decline', () => {
    render(
      <ProposalDecidedEvent
        data={{
          ...applied,
          outcome: 'declined',
          dismissReason: 'handled_elsewhere',
          rationale: 'Rolled back by the payments team',
        }}
        actor={nick}
      />
    );

    expect(screen.getByTestId('proposalDecidedEventReason')).toHaveTextContent(
      'Reason: Handled elsewhere — Rolled back by the payments team'
    );
  });

  it('shows no reason for a decline without one', () => {
    render(
      <ProposalDecidedEvent
        data={{ ...applied, outcome: 'declined', dismissReason: 'no_reason' }}
        actor={nick}
      />
    );

    expect(screen.queryByTestId('proposalDecidedEventReason')).not.toBeInTheDocument();
  });
});

describe('getProposalDecisionLabel', () => {
  it.each([
    [{ outcome: 'applied' }, 'Applied proposed action'],
    [{ outcome: 'approved', decisionMode: 'manual' }, 'Approved proposed action'],
    [{ outcome: 'approved', decisionMode: 'auto' }, 'Proposed action approved automatically'],
    [{ outcome: 'declined' }, 'Declined proposed action'],
    [{ outcome: 'reopened' }, 'Marked proposed action as not applied'],
  ] as const)('labels %o as "%s"', (overrides, label) => {
    expect(getProposalDecisionLabel({ ...applied, ...overrides })).toBe(label);
  });
});

describe('getProposalDecidedEventHeader', () => {
  it("shows the author's avatar, named for screen readers, and leaves what happened to the body", () => {
    const header = getProposalDecidedEventHeader(applied, nick);

    expect(typeof header.icon).toBe('function');
    expect(header.iconTitle).toBe('Nick C');
    expect(header.label).toBeUndefined();
  });

  it('reuses the avatar for the same author, so it is not remounted', () => {
    expect(getProposalDecidedEventHeader(applied, nick).icon).toBe(
      getProposalDecidedEventHeader({ ...applied, outcome: 'declined' }, nick).icon
    );
  });

  it("keeps an icon for an automatic approval, which was nobody's call", () => {
    expect(
      getProposalDecidedEventHeader({ ...applied, outcome: 'approved', decisionMode: 'auto' }, nick)
    ).toEqual({ icon: 'checkCircle', iconTitle: 'Proposed action approved automatically' });
  });
});

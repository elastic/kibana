/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { PROPOSAL_CATEGORY_TODO } from './constants';
import {
  getProposalDecisionOutcome,
  proposalDecidedEventSchema,
  toProposalDecidedEventData,
} from './decision_event';

const decidedBy = {
  username: 'nick',
  fullName: 'Nick C',
  email: 'nick@example.com',
  profileUid: 'u_nick',
};

describe('getProposalDecisionOutcome', () => {
  it('reads an approved to-do as applied', () => {
    expect(
      getProposalDecisionOutcome({ category: PROPOSAL_CATEGORY_TODO, decision: 'approved' })
    ).toBe('applied');
  });

  it('reads any other approved proposal as approved', () => {
    expect(getProposalDecisionOutcome({ category: 'workflow', decision: 'approved' })).toBe(
      'approved'
    );
    expect(getProposalDecisionOutcome({ decision: 'approved' })).toBe('approved');
  });

  it('reads a dismissal as declined', () => {
    expect(
      getProposalDecisionOutcome({ category: PROPOSAL_CATEGORY_TODO, decision: 'dismissed' })
    ).toBe('declined');
  });

  it('has no outcome while undecided', () => {
    expect(getProposalDecisionOutcome({ category: PROPOSAL_CATEGORY_TODO })).toBeUndefined();
  });
});

describe('toProposalDecidedEventData', () => {
  it('keeps the decider without the email', () => {
    const data = toProposalDecidedEventData(
      { id: 'p1', title: 'Merge fix PR #1489', decisionMode: 'manual', decidedBy },
      'applied'
    );

    expect(data).toEqual({
      proposalId: 'p1',
      title: 'Merge fix PR #1489',
      outcome: 'applied',
      runsAction: false,
      decisionMode: 'manual',
      decidedBy: { username: 'nick', fullName: 'Nick C', profileUid: 'u_nick' },
    });
    expect(proposalDecidedEventSchema.parse(data)).toEqual(data);
  });

  it('carries the reason and rationale of a decline only', () => {
    const proposal = {
      id: 'p1',
      title: 'Roll back',
      decidedBy,
      dismissReason: 'risk_accepted' as const,
      rationale: 'Fix is already rolling out',
    };

    expect(toProposalDecidedEventData(proposal, 'declined')).toMatchObject({
      dismissReason: 'risk_accepted',
      rationale: 'Fix is already rolling out',
    });
    expect(toProposalDecidedEventData(proposal, 'approved')).not.toHaveProperty('dismissReason');
    expect(toProposalDecidedEventData(proposal, 'approved')).not.toHaveProperty('rationale');
  });

  it('omits a decider nobody recorded', () => {
    expect(
      toProposalDecidedEventData({ id: 'p1', title: 'Roll back', decisionMode: 'auto' }, 'approved')
    ).toEqual({
      proposalId: 'p1',
      title: 'Roll back',
      outcome: 'approved',
      runsAction: false,
      decisionMode: 'auto',
    });
  });

  it('says whether approving it runs an action', () => {
    expect(
      toProposalDecidedEventData(
        { id: 'p1', title: 'Create rule', actionWorkflowId: 'create-rule' },
        'approved'
      ).runsAction
    ).toBe(true);
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { PROPOSAL_CATEGORY_TODO } from './constants';
import {
  getProposalDecisionOutcome,
  matchesProposalDecision,
  proposalDecidedEventSchema,
  toProposalDecidedEventData,
} from './decision_event';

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
  it('keeps only what the conversation already shows', () => {
    const data = toProposalDecidedEventData(
      {
        id: 'p1',
        title: 'Merge fix PR #1489',
        decidedBy: { username: 'nick', fullName: 'Nick C', email: 'nick@example.com' },
        rationale: 'private',
      } as Parameters<typeof toProposalDecidedEventData>[0],
      'applied'
    );

    expect(data).toEqual({ proposalId: 'p1', title: 'Merge fix PR #1489', outcome: 'applied' });
  });

  it('drops any other field a caller supplies', () => {
    expect(
      proposalDecidedEventSchema.parse({
        proposalId: 'p1',
        title: 'Roll back',
        outcome: 'declined',
        decidedBy: { username: 'someone-else' },
        rationale: 'made up',
      })
    ).toEqual({ proposalId: 'p1', title: 'Roll back', outcome: 'declined' });
  });
});

describe('matchesProposalDecision', () => {
  const todo = { category: PROPOSAL_CATEGORY_TODO };

  it.each([
    ['applied', { ...todo, decision: 'approved' }],
    ['approved', { category: 'tune', decision: 'approved' }],
    ['declined', { ...todo, decision: 'dismissed' }],
    ['reopened', { ...todo, decision: 'approved', supersededBy: 'p2' }],
  ] as const)('accepts %s when the record shows it', (outcome, proposal) => {
    expect(matchesProposalDecision(outcome, proposal)).toBe(true);
  });

  it.each([
    ['applied', { ...todo }],
    ['applied', { ...todo, decision: 'dismissed' }],
    ['approved', { ...todo, decision: 'approved' }],
    ['declined', { ...todo, decision: 'approved' }],
    ['reopened', { ...todo, decision: 'approved' }],
    ['reopened', { category: 'tune', decision: 'approved', supersededBy: 'p2' }],
  ] as const)('refuses %s when the record does not show it', (outcome, proposal) => {
    expect(matchesProposalDecision(outcome, proposal)).toBe(false);
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment';
import {
  DATE_TIME_FORMAT,
  getProposalCaption,
  getProposalDecision,
  getProposalTone,
  isProposalAborted,
  isProposalExpired,
} from './proposal_helpers';
import type { ApprovalProposal } from './types';

const proposal = (overrides: Partial<ApprovalProposal> = {}): ApprovalProposal => ({
  title: 'Tune the Okta rule',
  comment: 'Tune the noisy rule',
  impact: 'low',
  status: 'pending',
  ...overrides,
});

describe('getProposalTone', () => {
  it.each(['high', 'critical'] as const)('is danger for %s impact', (impact) => {
    expect(getProposalTone(proposal({ impact }))).toBe('danger');
  });

  it.each(['low', 'medium'] as const)('is primary for %s impact', (impact) => {
    expect(getProposalTone(proposal({ impact }))).toBe('primary');
  });

  it('shows a revised impact rather than the action metadata it replaced', () => {
    expect(
      getProposalTone(
        proposal({
          impact: 'high',
          action: { name: 'Isolate host', impact: 'low', approvalPolicy: 'always-gate' },
        })
      )
    ).toBe('danger');
  });

  it("falls back to the action's impact when the proposal sets none", () => {
    expect(
      getProposalTone(
        proposal({
          impact: undefined,
          action: { name: 'Isolate host', impact: 'critical', approvalPolicy: 'always-gate' },
        })
      )
    ).toBe('danger');
  });

  it('is primary when neither the proposal nor its action declares an impact', () => {
    expect(getProposalTone(proposal({ impact: undefined }))).toBe('primary');
  });
});

describe('getProposalCaption', () => {
  it('joins category and reversibility, capitalizing the stored-lowercase category', () => {
    expect(
      getProposalCaption(
        proposal({
          category: 'configure',
          action: { name: 'Isolate host', reversible: true, approvalPolicy: 'always-gate' },
        })
      )
    ).toBe('Configure • Reversible');
  });

  it("prefers the action's own category over the proposal's", () => {
    expect(
      getProposalCaption(
        proposal({
          category: 'configure',
          action: {
            name: 'Isolate host',
            category: 'response',
            reversible: false,
            approvalPolicy: 'always-gate',
          },
        })
      )
    ).toBe('Response • Irreversible');
  });

  it('omits reversibility when the action declares none', () => {
    expect(getProposalCaption(proposal({ category: 'configure' }))).toBe('Configure');
  });

  it('omits category when neither the proposal nor its action declares one', () => {
    expect(
      getProposalCaption(
        proposal({
          action: { name: 'Isolate host', reversible: true, approvalPolicy: 'always-gate' },
        })
      )
    ).toBe('Reversible');
  });

  it('is undefined when there is neither a category nor a reversibility flag', () => {
    expect(getProposalCaption(proposal())).toBeUndefined();
  });

  it('omits impact and the deadline by default, even when the proposal carries both', () => {
    expect(
      getProposalCaption(
        proposal({ category: 'configure', impact: 'high', expiresAt: '2999-01-05T17:00:00.000Z' })
      )
    ).toBe('Configure');
  });

  it('appends impact when includeRiskDetails is set', () => {
    expect(
      getProposalCaption(proposal({ category: 'configure', impact: 'high' }), {
        includeRiskDetails: true,
      })
    ).toBe('Configure • High impact');
  });

  it('appends the decision deadline, formatted the same way the host renders any other date', () => {
    const expiresAt = '2999-01-05T17:00:00.000Z';
    const formattedDeadline = moment(expiresAt).format(DATE_TIME_FORMAT);
    expect(
      getProposalCaption(proposal({ category: 'configure', impact: 'high', expiresAt }), {
        includeRiskDetails: true,
      })
    ).toBe(`Configure • High impact • Expires on ${formattedDeadline}`);
  });

  it('shows the expiry date and time once the decision window has passed', () => {
    const expiresAt = '2024-01-05T17:00:00.000Z';
    const formattedDeadline = moment(expiresAt).format(DATE_TIME_FORMAT);
    expect(
      getProposalCaption(
        proposal({ category: 'configure', impact: 'high', status: 'expired', expiresAt }),
        { includeRiskDetails: true }
      )
    ).toBe(`Configure • High impact • Expired on ${formattedDeadline}`);
  });

  it('says the workflow stopped, not when it would have expired, once the proposal is aborted', () => {
    expect(
      getProposalCaption(
        proposal({
          category: 'configure',
          impact: 'high',
          status: 'aborted',
          expiresAt: '2999-01-05T17:00:00.000Z',
        }),
        { includeRiskDetails: true }
      )
    ).toBe('Configure • High impact • Stopped before a decision');
  });

  it('omits the deadline once someone has decided, since it no longer applies', () => {
    expect(
      getProposalCaption(
        proposal({
          category: 'configure',
          impact: 'high',
          expiresAt: '2999-01-05T17:00:00.000Z',
          decision: 'approved',
          status: 'succeeded',
        }),
        { includeRiskDetails: true }
      )
    ).toBe('Configure • High impact');
  });

  it('omits the deadline segment entirely when the proposal carries no expiresAt', () => {
    expect(
      getProposalCaption(proposal({ category: 'configure', impact: 'high' }), {
        includeRiskDetails: true,
      })
    ).toBe('Configure • High impact');
  });
});

describe('getProposalDecision', () => {
  it('is undefined while the proposal is still awaiting a decision', () => {
    expect(getProposalDecision(proposal())).toBeUndefined();
  });

  it('reads a decision as soon as it is present, without requiring decidedBy or decidedAt too', () => {
    // `decision` and `decidedAt` are always written together server-side (see
    // proposals_service.ts), but `decidedBy` can still be genuinely absent — this must not hide
    // a decision that plainly exists.
    expect(
      getProposalDecision(proposal({ decision: 'approved', status: 'succeeded' }))
    ).toMatchObject({ status: 'applied', actorName: 'Unknown user' });
  });

  it('passes decidedAt through as undefined rather than inventing one when the record has none', () => {
    // A fabricated "now" would read as real audit attribution and would keep changing on every
    // reopen — `ApprovalActorTime` renders the actor alone when `decidedAt` is absent instead.
    const decision = getProposalDecision(
      proposal({
        decision: 'approved',
        status: 'succeeded',
        decidedBy: { fullName: 'Ava', username: 'ava', email: null },
      })
    );
    expect(decision!.decidedAt).toBeUndefined();
  });

  it("prefers the decider's full name, falling back to username", () => {
    expect(
      getProposalDecision(
        proposal({
          decision: 'approved',
          status: 'succeeded',
          decidedBy: { fullName: null, username: 'bfishel', email: null },
          decidedAt: '2024-01-01T17:20:00.000Z',
        })
      )
    ).toMatchObject({ actorName: 'bfishel' });
  });

  it.each([
    ['pending', 'applying'],
    ['executing', 'applying'],
    ['succeeded', 'applied'],
    ['failed', 'failed'],
    ['no_action', 'no_action'],
  ] as const)('maps an approved decision with status %s to %s', (status, expected) => {
    expect(
      getProposalDecision(
        proposal({
          decision: 'approved',
          status,
          decidedBy: { fullName: 'Ava', username: 'ava', email: null },
          decidedAt: '2024-01-01T17:20:00.000Z',
        })
      )
    ).toMatchObject({ status: expected });
  });

  it('reads a dismissal as declined regardless of status', () => {
    expect(
      getProposalDecision(
        proposal({
          decision: 'dismissed',
          status: 'no_action',
          decidedBy: { fullName: 'Ava', username: 'ava', email: null },
          decidedAt: '2024-01-01T17:20:00.000Z',
        })
      )
    ).toMatchObject({ status: 'declined' });
  });

  it('reports a decline by its formatted dismiss reason', () => {
    expect(
      getProposalDecision(
        proposal({
          decision: 'dismissed',
          status: 'no_action',
          dismissReason: 'no_reason',
          rationale: 'Flag already off',
        })
      )
    ).toMatchObject({ status: 'declined', reason: 'Flag already off' });
  });

  it('reports a decline without a dismiss reason by its rationale alone', () => {
    expect(
      getProposalDecision(
        proposal({ decision: 'dismissed', status: 'no_action', rationale: 'Not needed' })
      )
    ).toMatchObject({ status: 'declined', reason: 'Not needed' });
  });

  it('reads an aborted proposal as aborted, with nobody named as having decided it', () => {
    expect(getProposalDecision(proposal({ status: 'aborted' }))).toMatchObject({
      status: 'aborted',
      actorName: undefined,
    });
  });

  it("reports a failed action's error as its reason", () => {
    expect(
      getProposalDecision(
        proposal({
          decision: 'approved',
          status: 'failed',
          executionError: 'The rule was changed after this proposal was created',
          rationale: 'Looks right',
        })
      )
    ).toMatchObject({
      status: 'failed',
      reason: 'The rule was changed after this proposal was created',
    });
  });
});

describe('isProposalExpired', () => {
  it('is true once the workflow settles the status as expired', () => {
    expect(isProposalExpired(proposal({ status: 'expired' }))).toBe(true);
  });

  it('is false for an aborted proposal, whose deadline did not pass', () => {
    expect(isProposalExpired(proposal({ status: 'aborted' }))).toBe(false);
  });

  it('is false for a proposal still awaiting a decision', () => {
    expect(isProposalExpired(proposal())).toBe(false);
  });
});

describe('isProposalAborted', () => {
  it('is true once the workflow settles the status as aborted', () => {
    expect(isProposalAborted(proposal({ status: 'aborted' }))).toBe(true);
  });

  it('is false for an expired proposal and for one still awaiting a decision', () => {
    expect(isProposalAborted(proposal({ status: 'expired' }))).toBe(false);
    expect(isProposalAborted(proposal())).toBe(false);
  });
});

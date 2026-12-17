/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TrailOutcome } from '@kbn/alertzero-common';
import { isKnownProposalStatus, proposalOutcome } from './outcome';

describe('proposalOutcome', () => {
  it.each<[string, string | undefined, TrailOutcome]>([
    ['pending', undefined, 'awaiting_decision'],
    ['pending', 'approved', 'awaiting_decision'],
    ['executing', 'approved', 'awaiting_decision'],
    ['succeeded', 'approved', 'closed_as_false_positive'],
    ['expired', undefined, 'expired'],
    ['failed', 'approved', 'action_failed'],
    ['no_action', 'dismissed', 'dismissed'],
    ['no_action', 'approved', 'no_action'],
    ['no_action', undefined, 'no_action'],
    ['superseded', undefined, 'awaiting_decision'],
  ])('status %s with decision %s is %s', (status, decision, expected) => {
    expect(proposalOutcome({ status, decision })).toBe(expected);
  });
});

describe('isKnownProposalStatus', () => {
  it('accepts every proposal status and rejects anything else', () => {
    for (const status of [
      'pending',
      'executing',
      'succeeded',
      'failed',
      'expired',
      'no_action',
      'superseded',
    ]) {
      expect(isKnownProposalStatus(status)).toBe(true);
    }
    expect(isKnownProposalStatus('archived')).toBe(false);
    expect(isKnownProposalStatus('toString')).toBe(false);
  });
});

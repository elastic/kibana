/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  RESPONSE_ACTION_STEP_KINDS,
  RESPONSE_ACTION_STEP_WAIT_TIMEOUT_LIMITS,
} from '../../../../../common/workflows/step_types/endpoint/response_actions/constants';
import {
  RESPONSE_ACTION_STEP_POLL_CEILINGS,
  RESPONSE_ACTION_STEP_POLL_POLICY,
} from './poll_settings';

describe('response action step poll settings', () => {
  it('should have the contract poll policy', () => {
    expect(RESPONSE_ACTION_STEP_POLL_POLICY).toEqual({
      strategy: 'exponential',
      initialMs: 5000,
      maxMs: 30000,
      jitter: true,
    });
  });

  it('should have the contract ceilings', () => {
    expect(RESPONSE_ACTION_STEP_POLL_CEILINGS).toEqual({
      confirm: { maxAttempts: 300, maxWaitMs: 30000 },
      retrieve: { maxAttempts: 6000, maxWaitMs: 30000 },
    });
  });

  it.each(RESPONSE_ACTION_STEP_KINDS)(
    'should have enough attempts to cover the maximum wait for %s with the shortest jittered delays',
    (kind) => {
      const policy = RESPONSE_ACTION_STEP_POLL_POLICY;
      const { maxAttempts, maxWaitMs } = RESPONSE_ACTION_STEP_POLL_CEILINGS[kind];
      const deadlineMs = RESPONSE_ACTION_STEP_WAIT_TIMEOUT_LIMITS[kind].maxMs;
      const multiplier = policy.multiplier ?? 2;

      // Jitter picks a delay in [computed/2, computed]; walk the minimum delay until the deadline.
      let elapsedMs = 0;
      let attemptsNeeded = 0;
      while (elapsedMs < deadlineMs) {
        const computedMs = Math.min(policy.initialMs * multiplier ** attemptsNeeded, policy.maxMs);
        const remainingMs = deadlineMs - elapsedMs;
        elapsedMs +=
          remainingMs < policy.maxMs
            ? Math.min(remainingMs, policy.initialMs)
            : Math.min(computedMs / 2, maxWaitMs);
        attemptsNeeded++;
      }

      expect(maxAttempts).toBeGreaterThanOrEqual(attemptsNeeded);
    }
  );
});

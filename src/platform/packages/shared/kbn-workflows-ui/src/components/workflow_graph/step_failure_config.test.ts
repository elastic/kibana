/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getStepMaxAttempts, getStepRetryDelay } from './step_failure_config';

describe('getStepRetryDelay', () => {
  it('returns the configured delay', () => {
    expect(
      getStepRetryDelay({ 'on-failure': { retry: { 'max-attempts': 3, delay: '10s' } } })
    ).toBe('10s');
    expect(getStepRetryDelay({ retry: { 'max-attempts': 3, delay: '2m' } })).toBe('2m');
  });

  it('does not invent a delay when none is configured', () => {
    // The engine retries immediately with the default fixed strategy.
    expect(getStepRetryDelay({ 'on-failure': { retry: { 'max-attempts': 3 } } })).toBeUndefined();
    expect(getStepRetryDelay({ retry: { 'max-attempts': 3, delay: '' } })).toBeUndefined();
  });

  it('returns nothing when retry is not configured', () => {
    expect(getStepRetryDelay({})).toBeUndefined();
    expect(getStepRetryDelay(undefined)).toBeUndefined();
  });
});

describe('getStepMaxAttempts', () => {
  it('reads both the step-level shortcut and on-failure.retry', () => {
    expect(getStepMaxAttempts({ retry: { 'max-attempts': 3 } })).toBe(3);
    expect(getStepMaxAttempts({ 'on-failure': { retry: { 'max-attempts': 2 } } })).toBe(2);
    expect(getStepMaxAttempts({})).toBeUndefined();
  });
});

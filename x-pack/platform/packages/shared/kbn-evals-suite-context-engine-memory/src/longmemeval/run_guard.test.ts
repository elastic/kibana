/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createRunGuard } from './run_guard';

describe('createRunGuard', () => {
  it('keeps going while failures are isolated, and a success resets the count', () => {
    const guard = createRunGuard({ questions: 10 });

    guard.recordAttempt({ ok: false });
    guard.recordAttempt({ ok: false });
    guard.recordAttempt({ ok: true });
    guard.recordAttempt({ ok: false });
    guard.recordAttempt({ ok: false });

    expect(guard.stopReason()).toBeUndefined();
    expect(guard.summary().consecutiveFailures).toBe(2);
  });

  it('stops after enough failures in a row, saying why', () => {
    const guard = createRunGuard({ questions: 10, maxConsecutiveFailures: 3 });

    guard.recordAttempt({ ok: false, reason: 'a' });
    guard.recordAttempt({ ok: false, reason: 'b' });
    guard.recordAttempt({ ok: false, reason: 'Only 0 of 498 events became visible' });

    expect(guard.stopReason()).toBe(
      '3 questions in a row failed, the last with: Only 0 of 498 events became visible'
    );
  });

  it('stops when a retry is wanted after the budget is spent', () => {
    const guard = createRunGuard({ questions: 10 });

    expect(guard.takeRetry('dreaming failed')).toBeDefined();
    expect(guard.takeRetry('recall failed')).toBeDefined();
    expect(guard.stopReason()).toBeUndefined();
    expect(guard.takeRetry('dreaming failed')).toBeUndefined();

    expect(guard.stopReason()).toBe('the retry budget of 2 was spent (dreaming failed)');
  });

  it('grants no retries once the run has stopped, and keeps the first reason', () => {
    const guard = createRunGuard({ questions: 100, maxConsecutiveFailures: 2 });
    guard.recordAttempt({ ok: false });
    guard.recordAttempt({ ok: false });

    expect(guard.takeRetry('dreaming failed')).toBeUndefined();
    guard.recordAttempt({ ok: false });

    expect(guard.stopReason()).toBe('2 questions in a row failed');
    expect(guard.summary().budget.used).toEqual([]);
  });

  it('counts failures in the order questions finish, not the order they started', () => {
    const guard = createRunGuard({ questions: 10, maxConsecutiveFailures: 3 });

    // Five questions in flight. They finish in this order: fail, ok, fail, fail, fail.
    guard.recordAttempt({ ok: false, reason: 'q3' });
    guard.recordAttempt({ ok: true });
    guard.recordAttempt({ ok: false, reason: 'q2' });
    guard.recordAttempt({ ok: false, reason: 'q5' });
    expect(guard.stopReason()).toBeUndefined();

    guard.recordAttempt({ ok: false, reason: 'q4' });

    expect(guard.stopReason()).toContain('3 questions in a row failed');
    expect(guard.stopReason()).toContain('q4');
  });

  it('does not let a question that finishes after the stop clear it', () => {
    const guard = createRunGuard({ questions: 10, maxConsecutiveFailures: 2 });
    guard.recordAttempt({ ok: false, reason: 'first' });
    guard.recordAttempt({ ok: false, reason: 'second' });
    const reason = guard.stopReason();

    guard.recordAttempt({ ok: true });
    guard.recordAttempt({ ok: true });

    expect(reason).toBeDefined();
    expect(guard.stopReason()).toBe(reason);
  });
});

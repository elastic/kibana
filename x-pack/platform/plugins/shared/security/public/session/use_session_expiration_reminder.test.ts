/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';

import type { SessionState } from './session_timeout';
import { getTimeLeft, useSessionExpirationReminder } from './use_session_expiration_reminder';
import { SESSION_GRACE_PERIOD_MS } from '../../common/constants';

const createState = (secondsUntilLogout: number): SessionState => ({
  lastExtensionTime: Date.now(),
  expiresInMs: secondsUntilLogout * 1000 + SESSION_GRACE_PERIOD_MS,
  canBeExtended: true,
});

const advanceBySeconds = (seconds: number) =>
  act(() => {
    jest.advanceTimersByTime(seconds * 1000);
  });

describe('useSessionExpirationReminder', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('returns a reminder 60 and 15 seconds before logout', () => {
    const state = createState(5 * 60);
    const { result } = renderHook(() => useSessionExpirationReminder(state));

    expect(result.current).toBeUndefined();

    advanceBySeconds(4 * 60 - 1);
    expect(result.current).toBeUndefined();

    advanceBySeconds(1);
    expect(result.current).toBe(60);

    advanceBySeconds(44);
    expect(result.current).toBe(60);

    advanceBySeconds(1);
    expect(result.current).toBe(15);
  });

  it('skips reminders that are already due when the warning appears', () => {
    const state = createState(50);
    const { result } = renderHook(() => useSessionExpirationReminder(state));

    expect(result.current).toBeUndefined();

    advanceBySeconds(35);
    expect(result.current).toBe(15);
  });

  it('does not return a reminder when the session does not expire', () => {
    const state: SessionState = {
      lastExtensionTime: Date.now(),
      expiresInMs: null,
      canBeExtended: true,
    };
    const { result } = renderHook(() => useSessionExpirationReminder(state));

    advanceBySeconds(10 * 60);
    expect(result.current).toBeUndefined();
  });

  it('reschedules reminders when the session is extended', () => {
    const { result, rerender } = renderHook(
      ({ state }: { state: SessionState }) => useSessionExpirationReminder(state),
      { initialProps: { state: createState(70) } }
    );

    advanceBySeconds(5);
    rerender({ state: createState(5 * 60) });

    advanceBySeconds(10);
    expect(result.current).toBeUndefined();
  });

  it('clears a reminder that already fired when the session is extended', () => {
    const { result, rerender } = renderHook(
      ({ state }: { state: SessionState }) => useSessionExpirationReminder(state),
      { initialProps: { state: createState(70) } }
    );

    advanceBySeconds(10);
    expect(result.current).toBe(60);

    rerender({ state: createState(5 * 60) });
    expect(result.current).toBeUndefined();
  });
});

describe('getTimeLeft', () => {
  it.each([
    [300, { unit: 'minute', count: 5 }],
    [298.5, { unit: 'minute', count: 5 }],
    [149.5, { unit: 'minute', count: 2 }],
    [120, { unit: 'minute', count: 2 }],
    [90, { unit: 'second', count: 90 }],
    [60, { unit: 'minute', count: 1 }],
    [15, { unit: 'second', count: 15 }],
    [-1, { unit: 'second', count: 0 }],
  ])('formats %s seconds', (seconds, expected) => {
    expect(getTimeLeft(seconds)).toEqual(expected);
  });
});

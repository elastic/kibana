/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject } from 'rxjs';
import type {
  UnitHealthClient,
  UnitLiveness,
} from '../../../services/unit_health_client/unit_health_client';
import { createUnitHealth$, HEALTH_REQUEST_STATE, type UnitHealth } from './unit_health_stream';

const POLL_MS = 30_000;

const up: UnitLiveness = { state: 'up', last_seen: '2026-12-04T12:00:00.000Z' };
const down: UnitLiveness = { state: 'down', last_seen: '2026-12-04T12:00:00.000Z' };

type FetchHealth = UnitHealthClient['fetchHealth'];

const setup = (fetchHealth: FetchHealth) => {
  const visible$ = new BehaviorSubject(true);
  const emitted: UnitHealth[] = [];
  const subscription = createUnitHealth$({
    client: { fetchHealth },
    pollIntervalMs: POLL_MS,
    pageVisible$: visible$,
  }).subscribe((health) => emitted.push(health));
  return { visible$, emitted, subscription };
};

describe('createUnitHealth$', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('is pending until the first response, then the liveness state', async () => {
    const fetchHealth = jest.fn().mockResolvedValue(up);
    const { emitted, subscription } = setup(fetchHealth);

    expect(emitted).toEqual([HEALTH_REQUEST_STATE.pending]);

    await jest.advanceTimersByTimeAsync(0);

    expect(emitted).toEqual([HEALTH_REQUEST_STATE.pending, 'up']);
    subscription.unsubscribe();
  });

  it('asks again at every poll interval and follows the state', async () => {
    const fetchHealth = jest.fn().mockResolvedValueOnce(up).mockResolvedValue(down);
    const { emitted, subscription } = setup(fetchHealth);

    await jest.advanceTimersByTimeAsync(0);
    await jest.advanceTimersByTimeAsync(POLL_MS);

    expect(fetchHealth).toHaveBeenCalledTimes(2);
    expect(emitted).toEqual([HEALTH_REQUEST_STATE.pending, 'up', 'down']);
    subscription.unsubscribe();
  });

  it('is not found when the unit was never saved', async () => {
    const fetchHealth = jest.fn().mockResolvedValue(null);
    const { emitted, subscription } = setup(fetchHealth);

    await jest.advanceTimersByTimeAsync(0);

    expect(emitted).toEqual([HEALTH_REQUEST_STATE.pending, HEALTH_REQUEST_STATE.notFound]);
    subscription.unsubscribe();
  });

  it('is failed when the first request fails', async () => {
    const fetchHealth = jest.fn().mockRejectedValue(new Error('boom'));
    const { emitted, subscription } = setup(fetchHealth);

    await jest.advanceTimersByTimeAsync(0);

    expect(emitted).toEqual([HEALTH_REQUEST_STATE.pending, HEALTH_REQUEST_STATE.failed]);
    subscription.unsubscribe();
  });

  it('keeps the last state when a later request fails, and follows the next response', async () => {
    const fetchHealth = jest
      .fn()
      .mockResolvedValueOnce(down)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce(up);
    const { emitted, subscription } = setup(fetchHealth);

    await jest.advanceTimersByTimeAsync(0);
    await jest.advanceTimersByTimeAsync(POLL_MS);
    await jest.advanceTimersByTimeAsync(POLL_MS);

    expect(emitted).toEqual([
      HEALTH_REQUEST_STATE.pending,
      'down',
      // The failed poll keeps `down`, so the value repeats.
      'down',
      'up',
    ]);
    subscription.unsubscribe();
  });

  it('does not start a request while the previous one is still running', async () => {
    const fetchHealth = jest.fn(() => new Promise<UnitLiveness | null>(() => {}));
    const { subscription } = setup(fetchHealth);

    await jest.advanceTimersByTimeAsync(POLL_MS * 3);

    expect(fetchHealth).toHaveBeenCalledTimes(1);
    subscription.unsubscribe();
  });

  describe('page visibility', () => {
    it('stops polling while the page is hidden, and asks at once when it is back', async () => {
      const fetchHealth = jest.fn().mockResolvedValue(up);
      const { visible$, subscription } = setup(fetchHealth);

      await jest.advanceTimersByTimeAsync(0);
      visible$.next(false);
      await jest.advanceTimersByTimeAsync(POLL_MS * 4);

      expect(fetchHealth).toHaveBeenCalledTimes(1);

      visible$.next(true);
      await jest.advanceTimersByTimeAsync(0);

      expect(fetchHealth).toHaveBeenCalledTimes(2);
      subscription.unsubscribe();
    });

    it('aborts the request in flight when the page is hidden', async () => {
      const signals: AbortSignal[] = [];
      const fetchHealth = jest.fn(({ signal }: { signal: AbortSignal }) => {
        signals.push(signal);
        return new Promise<UnitLiveness | null>(() => {});
      });
      const { visible$, subscription } = setup(fetchHealth);

      await jest.advanceTimersByTimeAsync(0);
      expect(signals[0].aborted).toBe(false);

      visible$.next(false);

      expect(signals[0].aborted).toBe(true);
      subscription.unsubscribe();
    });

    it('does not ask at all for a page that opens hidden', async () => {
      const fetchHealth = jest.fn().mockResolvedValue(up);
      const visible$ = new BehaviorSubject(false);
      const subscription = createUnitHealth$({
        client: { fetchHealth },
        pollIntervalMs: POLL_MS,
        pageVisible$: visible$,
      }).subscribe();

      await jest.advanceTimersByTimeAsync(POLL_MS * 2);

      expect(fetchHealth).not.toHaveBeenCalled();
      subscription.unsubscribe();
    });
  });

  it('aborts the request in flight and stops polling when the subscriber leaves', async () => {
    const signals: AbortSignal[] = [];
    const fetchHealth = jest.fn(({ signal }: { signal: AbortSignal }) => {
      signals.push(signal);
      return new Promise<UnitLiveness | null>(() => {});
    });
    const { subscription } = setup(fetchHealth);

    await jest.advanceTimersByTimeAsync(0);
    subscription.unsubscribe();
    await jest.advanceTimersByTimeAsync(POLL_MS * 3);

    expect(signals[0].aborted).toBe(true);
    expect(fetchHealth).toHaveBeenCalledTimes(1);
  });

  it('does not report an aborted request as a failure', async () => {
    const fetchHealth = jest.fn(
      ({ signal }: { signal: AbortSignal }) =>
        new Promise<UnitLiveness | null>((_, reject) =>
          signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        )
    );
    const { visible$, emitted, subscription } = setup(fetchHealth);

    await jest.advanceTimersByTimeAsync(0);
    visible$.next(false);
    await jest.advanceTimersByTimeAsync(0);

    expect(emitted).toEqual([HEALTH_REQUEST_STATE.pending]);
    subscription.unsubscribe();
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import type { SessionsStatus, SessionsStatusResponse } from '../../../../common/sessions';
import { useApiClient } from '../../../hooks/use_api_client';
import {
  STATUS_FAST_REFRESH_WINDOW_MS,
  STATUS_REFRESH_MS,
  STATUS_SLOW_REFRESH_MS,
  useSessionsStatusState,
} from './use_sessions_status';

const STATUS_ENDPOINT = 'GET /internal/digital_experience/sessions/status';
const ENABLE_ENDPOINT = 'POST /internal/digital_experience/sessions/enable';

jest.mock('../../../hooks/use_api_client');

/** A status the tests tell apart by the point its summaries reached. */
const statusOf = (marker: string) =>
  ({ installed: true, summarizedUntil: marker }) as SessionsStatus;

/** A promise and the function that resolves it. */
const deferred = <T>() => {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

describe('useSessionsStatusState', () => {
  const fetch = jest.fn();

  beforeEach(() => {
    jest.mocked(useApiClient).mockReturnValue({ fetch } as never);
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('keeps what enabling answered over a status requested before enabling finished', async () => {
    const poll = deferred<SessionsStatus>();
    fetch
      .mockResolvedValueOnce(statusOf('before'))
      .mockReturnValueOnce(poll.promise)
      .mockResolvedValueOnce(statusOf('enabled'))
      .mockResolvedValueOnce(statusOf('after'));
    const { result } = renderHook(() => useSessionsStatusState());
    await waitFor(() => expect(result.current.status).toEqual(statusOf('before')));

    // A poll starts, then enabling finishes before the poll answers.
    act(() => result.current.refresh());
    await act(() => result.current.enable());
    expect(result.current.status).toEqual(statusOf('enabled'));

    await act(async () => poll.resolve(statusOf('before')));
    expect(result.current.status).toEqual(statusOf('enabled'));

    // A status requested after enabling replaces it.
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.status).toEqual(statusOf('after')));
  });

  describe('setting sessions up by itself', () => {
    const notSetUp = (autoEnable: boolean) => ({ installed: false, autoEnable }) as SessionsStatus;

    const respondWith = (status: SessionsStatus, enable: () => Promise<SessionsStatus>) =>
      fetch.mockImplementation((endpoint: string) =>
        endpoint === ENABLE_ENDPOINT ? enable() : Promise.resolve(status)
      );

    const enableCalls = () => fetch.mock.calls.filter(([endpoint]) => endpoint === ENABLE_ENDPOINT);

    it('sets them up when the status says the user can', async () => {
      respondWith(notSetUp(true), async () => statusOf('enabled'));
      const { result } = renderHook(() => useSessionsStatusState());

      await waitFor(() => expect(result.current.status).toEqual(statusOf('enabled')));
      expect(enableCalls()).toHaveLength(1);
    });

    it('waits to be asked when the user can not', async () => {
      respondWith(notSetUp(false), async () => statusOf('enabled'));
      const { result } = renderHook(() => useSessionsStatusState());

      await waitFor(() => expect(result.current.status).toEqual(notSetUp(false)));
      expect(enableCalls()).toHaveLength(0);
    });

    it('tries once, and keeps the error for the prompt to show', async () => {
      const failure = new Error('Could not enable sessions');
      respondWith(notSetUp(true), async () => {
        throw failure;
      });
      const { result } = renderHook(() => useSessionsStatusState());

      await waitFor(() => expect(result.current.enableError).toBe(failure));
      act(() => result.current.refresh());
      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
      expect(enableCalls()).toHaveLength(1);
    });
  });

  it('checks the status again while sessions rebuild, and stops once they are built', async () => {
    jest.useFakeTimers();
    try {
      fetch
        .mockResolvedValueOnce({ installed: true, rebuilding: true } as SessionsStatus)
        .mockResolvedValue({ installed: true, rebuilding: false } as SessionsStatus);
      const { result } = renderHook(() => useSessionsStatusState());
      await waitFor(() => expect(result.current.status?.rebuilding).toBe(true));

      await act(async () => jest.advanceTimersByTime(STATUS_REFRESH_MS));
      await waitFor(() => expect(result.current.status?.rebuilding).toBe(false));
      await act(async () => jest.advanceTimersByTime(3 * STATUS_REFRESH_MS));

      expect(fetch.mock.calls.filter(([endpoint]) => endpoint === STATUS_ENDPOINT)).toHaveLength(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('checks the status again while only the mobile sessions rebuild', async () => {
    jest.useFakeTimers();
    try {
      const mobileOf = (rebuilding: boolean) =>
        ({
          installed: true,
          rebuilding: false,
          mobile: { installed: true, rebuilding },
        }) as SessionsStatusResponse;
      fetch.mockResolvedValueOnce(mobileOf(true)).mockResolvedValue(mobileOf(false));
      const { result } = renderHook(() => useSessionsStatusState());
      await waitFor(() => expect(result.current.status?.mobile.rebuilding).toBe(true));

      await act(async () => jest.advanceTimersByTime(STATUS_REFRESH_MS));
      await waitFor(() => expect(result.current.status?.mobile.rebuilding).toBe(false));
      await act(async () => jest.advanceTimersByTime(3 * STATUS_REFRESH_MS));

      expect(fetch.mock.calls.filter(([endpoint]) => endpoint === STATUS_ENDPOINT)).toHaveLength(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('lets a slow status request finish rather than checking over it again', async () => {
    jest.useFakeTimers();
    try {
      const slow = deferred<SessionsStatus>();
      fetch
        .mockResolvedValueOnce({ installed: true, rebuilding: true } as SessionsStatus)
        .mockReturnValueOnce(slow.promise)
        .mockResolvedValue({ installed: true, rebuilding: true } as SessionsStatus);
      const { result } = renderHook(() => useSessionsStatusState());
      await waitFor(() => expect(result.current.status?.rebuilding).toBe(true));
      const statusCalls = () =>
        fetch.mock.calls.filter(([endpoint]) => endpoint === STATUS_ENDPOINT).length;

      await act(async () => jest.advanceTimersByTime(STATUS_REFRESH_MS));
      expect(statusCalls()).toBe(2);
      // The second request takes longer than the interval: the checks in between wait for it.
      await act(async () => jest.advanceTimersByTime(3 * STATUS_REFRESH_MS));
      expect(statusCalls()).toBe(2);

      await act(async () => slow.resolve({ installed: true, rebuilding: true } as SessionsStatus));
      await act(async () => jest.advanceTimersByTime(STATUS_REFRESH_MS));
      expect(statusCalls()).toBe(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('checks a long rebuild less often once it has outlasted the first catch-up', async () => {
    jest.useFakeTimers();
    try {
      fetch.mockResolvedValue({ installed: true, rebuilding: true } as SessionsStatus);
      const { result } = renderHook(() => useSessionsStatusState());
      await waitFor(() => expect(result.current.status?.rebuilding).toBe(true));
      const statusCalls = () =>
        fetch.mock.calls.filter(([endpoint]) => endpoint === STATUS_ENDPOINT).length;

      // The fast window, one check at a time so each is let finish.
      for (let elapsed = 0; elapsed < STATUS_FAST_REFRESH_WINDOW_MS; elapsed += STATUS_REFRESH_MS) {
        await act(async () => jest.advanceTimersByTime(STATUS_REFRESH_MS));
      }
      const afterFastWindow = statusCalls();
      expect(afterFastWindow).toBeGreaterThan(10);

      await act(async () => jest.advanceTimersByTime(STATUS_SLOW_REFRESH_MS - 1));
      expect(statusCalls()).toBe(afterFastWindow);
      await act(async () => jest.advanceTimersByTime(1));
      expect(statusCalls()).toBe(afterFastWindow + 1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps checking a long rebuild slowly when a page leaves and shows it again', async () => {
    jest.useFakeTimers();
    try {
      fetch.mockResolvedValue({ installed: true, rebuilding: true } as SessionsStatus);
      const { result, rerender } = renderHook(
        ({ isWatched }) => useSessionsStatusState({ isWatched }),
        { initialProps: { isWatched: true } }
      );
      await waitFor(() => expect(result.current.status?.rebuilding).toBe(true));
      const statusCalls = () =>
        fetch.mock.calls.filter(([endpoint]) => endpoint === STATUS_ENDPOINT).length;

      // The fast window passes with a page away from the rebuild for most of it.
      rerender({ isWatched: false });
      await act(async () => jest.advanceTimersByTime(STATUS_FAST_REFRESH_WINDOW_MS + 1_000));
      rerender({ isWatched: true });
      // Showing it again checks at once, as it may have finished meanwhile.
      await waitFor(() => expect(statusCalls()).toBe(2));

      await act(async () => jest.advanceTimersByTime(STATUS_SLOW_REFRESH_MS - 1));
      expect(statusCalls()).toBe(2);
      await act(async () => jest.advanceTimersByTime(1));
      expect(statusCalls()).toBe(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('refreshes unless a request is still waiting for its answer', async () => {
    const slow = deferred<SessionsStatus>();
    fetch.mockResolvedValueOnce(statusOf('first')).mockReturnValueOnce(slow.promise);
    const { result } = renderHook(() => useSessionsStatusState());
    await waitFor(() => expect(result.current.status).toEqual(statusOf('first')));
    const statusCalls = () =>
      fetch.mock.calls.filter(([endpoint]) => endpoint === STATUS_ENDPOINT).length;

    act(() => {
      result.current.refreshIfIdle();
      result.current.refreshIfIdle();
    });
    expect(statusCalls()).toBe(2);

    await act(async () => slow.resolve(statusOf('second')));
    await waitFor(() => expect(result.current.status).toEqual(statusOf('second')));
    fetch.mockResolvedValueOnce(statusOf('third'));
    act(() => result.current.refreshIfIdle());
    await waitFor(() => expect(result.current.status).toEqual(statusOf('third')));
    expect(statusCalls()).toBe(3);
  });

  it('checks a rebuild again at once when a page shows it again, as it may have finished meanwhile', async () => {
    fetch
      .mockResolvedValueOnce({ installed: true, rebuilding: true } as SessionsStatus)
      .mockResolvedValue({ installed: true, rebuilding: false } as SessionsStatus);
    const { result, rerender } = renderHook(
      ({ isWatched }) => useSessionsStatusState({ isWatched }),
      { initialProps: { isWatched: true } }
    );
    await waitFor(() => expect(result.current.status?.rebuilding).toBe(true));

    rerender({ isWatched: false });
    expect(fetch).toHaveBeenCalledTimes(1);
    rerender({ isWatched: true });

    // Without waiting for the next poll
    await waitFor(() => expect(result.current.status?.rebuilding).toBe(false));
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

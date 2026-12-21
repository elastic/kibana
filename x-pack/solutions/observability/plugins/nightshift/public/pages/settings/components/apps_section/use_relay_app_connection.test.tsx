/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { RELAY_APP_CONNECTION_STATUS, type SlackAppStatusResponse } from '@kbn/elastic-apps-common';
import {
  useRelayAppConnection,
  RELAY_APP_CONNECTION_STATUS_QUERY_KEY,
} from './use_relay_app_connection';
import { useKibana } from '../../../../hooks/use_kibana';

jest.mock('../../../../hooks/use_kibana', () => ({
  useKibana: jest.fn(),
}));

const mockUseKibana = useKibana as jest.MockedFunction<typeof useKibana>;

const POLL_INTERVAL_MS = 3_000;
const POLL_TIMEOUT_MS = 2 * 60 * 1_000;

const httpGet = jest.fn();
const httpPost = jest.fn();
const addError = jest.fn();

const statusResponse = (
  status: SlackAppStatusResponse['status'],
  overrides: Partial<SlackAppStatusResponse> = {}
): SlackAppStatusResponse => ({ available: true, status, ...overrides });

const createFakeAuthWindow = () => ({
  closed: false,
  opener: window as unknown as Window | null,
  location: { replace: jest.fn() },
  close: jest.fn(),
});

const createSetup = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, wrapper };
};

// Flushes the microtask queue alongside any pending timers, so the async
// http.get/post mocks resolve without needing to run for real wall-clock time.
const flush = (ms = 0) => act(() => jest.advanceTimersByTimeAsync(ms));

describe('useRelayAppConnection', () => {
  let authWindow: ReturnType<typeof createFakeAuthWindow>;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    authWindow = createFakeAuthWindow();
    jest.spyOn(window, 'open').mockImplementation(() => authWindow as unknown as Window);
    mockUseKibana.mockReturnValue({
      services: {
        http: { get: httpGet, post: httpPost },
        notifications: { toasts: { addError } },
      },
    } as any);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('does not poll when the connection is not in progress', async () => {
    httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.notConnected));
    const { wrapper } = createSetup();
    renderHook(() => useRelayAppConnection(), { wrapper });

    await flush();
    expect(httpGet).toHaveBeenCalledTimes(1);

    await flush(POLL_INTERVAL_MS * 3);
    expect(httpGet).toHaveBeenCalledTimes(1);
  });

  it('does not poll when the connection is already completed (connected/error)', async () => {
    httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.connected));
    const { wrapper } = createSetup();
    renderHook(() => useRelayAppConnection(), { wrapper });

    await flush();
    expect(httpGet).toHaveBeenCalledTimes(1);

    await flush(POLL_INTERVAL_MS * 3);
    expect(httpGet).toHaveBeenCalledTimes(1);
  });

  // Regression coverage: a page load (or reload) that observes an install
  // already `oauth_in_progress` — e.g. started from another tab — must poll,
  // not just fetch once and stop, since pollDeadlineRef starts at 0 without a
  // connect() call ever having run in this hook instance.
  it('polls when the status is in-progress on mount, without calling connect', async () => {
    httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.oauthInProgress));
    const { wrapper } = createSetup();
    renderHook(() => useRelayAppConnection(), { wrapper });

    await flush();
    expect(httpGet).toHaveBeenCalledTimes(1);

    await flush(POLL_INTERVAL_MS);
    expect(httpGet).toHaveBeenCalledTimes(2);

    await flush(POLL_INTERVAL_MS);
    expect(httpGet).toHaveBeenCalledTimes(3);
  });

  it('reports a timed-out install and still catches a late approval on a manual refetch', async () => {
    httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.oauthInProgress));
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useRelayAppConnection(), { wrapper });

    await flush();
    expect(result.current.pollTimedOut).toBe(false);

    await flush(POLL_TIMEOUT_MS);
    expect(result.current.pollTimedOut).toBe(true);

    httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.connected));
    await act(async () => {
      result.current.retryStatusRequest();
    });
    await flush();
    expect(result.current.status).toBe(RELAY_APP_CONNECTION_STATUS.connected);
    expect(result.current.pollTimedOut).toBe(false);
  });

  it('stops polling once the poll timeout elapses while still in progress', async () => {
    httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.oauthInProgress));
    const { wrapper } = createSetup();
    renderHook(() => useRelayAppConnection(), { wrapper });

    await flush();
    const callsBeforeTimeout = httpGet.mock.calls.length;

    // Run past the poll timeout; it should have kept polling right up until then.
    await flush(POLL_TIMEOUT_MS);
    const callsAtTimeout = httpGet.mock.calls.length;
    expect(callsAtTimeout).toBeGreaterThan(callsBeforeTimeout);

    // No further polling once the deadline has passed.
    await flush(POLL_INTERVAL_MS * 5);
    expect(httpGet).toHaveBeenCalledTimes(callsAtTimeout);
  });

  it('stops polling when the in-progress install resolves and resets the deadline', async () => {
    httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.oauthInProgress));
    const { wrapper } = createSetup();
    renderHook(() => useRelayAppConnection(), { wrapper });

    await flush();
    const callsBeforeConnected = httpGet.mock.calls.length;

    // Install completes — status returns connected.
    httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.connected));
    await flush(POLL_INTERVAL_MS);
    const callsAfterConnected = httpGet.mock.calls.length;
    expect(callsAfterConnected).toBeGreaterThan(callsBeforeConnected);

    // No more polling after that.
    await flush(POLL_INTERVAL_MS * 5);
    expect(httpGet).toHaveBeenCalledTimes(callsAfterConnected);
  });

  // Regression coverage: the tab must be opened synchronously (before the
  // `await` on the connect request) so it carries the click's user-activation
  // and isn't treated as an unsolicited popup. Opening it from `onSuccess`
  // (after the network round-trip) gets silently blocked by most browsers
  // with default popup settings, leaving the card stuck "waiting" with no
  // consent tab.
  it('connect() opens a blank tab synchronously, detaches its opener, then navigates it once the authorize URL is known', async () => {
    httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.notConnected));
    httpPost.mockResolvedValue({ authorizeUrl: 'https://slack/oauth' });
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useRelayAppConnection(), { wrapper });
    await flush();

    httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.oauthInProgress));

    const connectPromise = result.current.connect();
    // The tab is opened (and detached) before the connect request resolves.
    expect(window.open).toHaveBeenCalledWith('', '_blank');
    expect(authWindow.opener).toBeNull();
    expect(authWindow.location.replace).not.toHaveBeenCalled();

    await act(async () => {
      await connectPromise;
    });

    expect(authWindow.location.replace).toHaveBeenCalledWith('https://slack/oauth');

    const callsAfterConnect = httpGet.mock.calls.length;
    await flush(POLL_INTERVAL_MS);
    expect(httpGet.mock.calls.length).toBeGreaterThan(callsAfterConnect);
  });

  it('closes the pre-opened tab when the connect request fails', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.notConnected));
    httpPost.mockRejectedValue(new Error('relay down'));
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useRelayAppConnection(), { wrapper });
    await flush();

    await act(async () => {
      await result.current.connect().catch(() => undefined);
    });

    expect(authWindow.close).toHaveBeenCalledTimes(1);
    expect(authWindow.location.replace).not.toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });

  it('does not throw when the browser blocks the pre-opened tab', async () => {
    jest.spyOn(window, 'open').mockReturnValue(null);
    httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.notConnected));
    httpPost.mockResolvedValue({ authorizeUrl: 'https://slack/oauth' });
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useRelayAppConnection(), { wrapper });
    await flush();

    await act(async () => {
      await expect(result.current.connect()).resolves.toBeUndefined();
    });
  });

  it('disconnect() posts to the disconnect route with no connection id', async () => {
    httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.connected));
    httpPost.mockResolvedValue({ status: 'disconnected' });
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useRelayAppConnection(), { wrapper });
    await flush();

    await act(async () => {
      await result.current.disconnect();
    });

    expect(httpPost).toHaveBeenCalledWith('/internal/elastic_apps/slack/disconnect');
  });

  it.each([
    {
      status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
      tenantKey: undefined,
      expectedBody: { cancelPendingInstall: true },
    },
    {
      status: RELAY_APP_CONNECTION_STATUS.pendingConfirmation,
      tenantKey: 'T0123ABC',
      expectedBody: { cancelPendingInstall: true, tenantKey: 'T0123ABC' },
    },
  ])(
    'cancels only the pending install during $status and refreshes the status',
    async ({ status, tenantKey, expectedBody }) => {
      httpGet.mockResolvedValue(statusResponse(status));
      httpPost.mockResolvedValue({ status: 'disconnected' });
      const { wrapper } = createSetup();
      const { result } = renderHook(() => useRelayAppConnection(), { wrapper });
      await flush();
      expect(result.current.status).toBe(status);

      httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.notConnected));
      await act(async () => {
        await result.current.cancelPendingInstall(tenantKey);
      });
      await flush();

      expect(httpPost).toHaveBeenCalledTimes(1);
      const [[route, { body }]] = httpPost.mock.calls;
      expect(route).toBe('/internal/elastic_apps/slack/disconnect');
      expect(JSON.parse(body)).toEqual(expectedBody);
      expect(result.current.status).toBe(RELAY_APP_CONNECTION_STATUS.notConnected);
    }
  );

  it('does not poll while a workspace is awaiting confirmation, and exposes it', async () => {
    const workspace = { tenantKey: 'T0123ABC', name: 'Acme', url: 'https://acme.slack.com/' };
    httpGet.mockResolvedValue(
      statusResponse(RELAY_APP_CONNECTION_STATUS.pendingConfirmation, { workspace })
    );
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useRelayAppConnection(), { wrapper });

    await flush();
    await flush(POLL_INTERVAL_MS * 3);

    expect(httpGet).toHaveBeenCalledTimes(1);
    expect(result.current.workspace).toEqual(workspace);
  });

  it('confirm() posts the tenant key to the confirm route and refreshes the status', async () => {
    httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.pendingConfirmation));
    httpPost.mockResolvedValue({ status: 'connected' });
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useRelayAppConnection(), { wrapper });
    await flush();

    httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.connected));
    await act(async () => {
      await result.current.confirm('T0123ABC');
    });
    await flush();

    expect(httpPost).toHaveBeenCalledWith('/internal/elastic_apps/slack/confirm', {
      body: JSON.stringify({ tenantKey: 'T0123ABC' }),
    });
    expect(result.current.status).toBe(RELAY_APP_CONNECTION_STATUS.connected);
  });

  it('surfaces a toast error when confirm fails', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.pendingConfirmation));
    httpPost.mockRejectedValue(new Error('workspace changed'));
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useRelayAppConnection(), { wrapper });
    await flush();

    await act(async () => {
      await result.current.confirm('T0123ABC').catch(() => undefined);
    });

    expect(addError).toHaveBeenCalledTimes(1);
    consoleErrorSpy.mockRestore();
  });

  // Regression coverage: the deadline must reset when the connection is no longer in-progress
  // so a later reconnect gets a fresh polling window instead of one capped by the
  // time remaining from the previous install's deadline.
  it('resets the poll deadline when the install resolves, so a subsequent connect gets a fresh window', async () => {
    httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.oauthInProgress));
    httpPost.mockResolvedValue({ status: 'disconnected' });
    const { wrapper, queryClient } = createSetup();
    const { result } = renderHook(() => useRelayAppConnection(), { wrapper });

    // Let most of the poll window elapse.
    await flush();
    await flush(POLL_TIMEOUT_MS - POLL_INTERVAL_MS);

    // Disconnect: status now returns not_connected → deadline resets.
    httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.notConnected));
    await act(async () => {
      await result.current.disconnect();
    });

    // A new in-progress connection appears (user reconnects).
    httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.oauthInProgress));
    await act(() =>
      queryClient.invalidateQueries({ queryKey: RELAY_APP_CONNECTION_STATUS_QUERY_KEY })
    );
    const callsAfterReconnectObserved = httpGet.mock.calls.length;

    // Almost a full new poll window should still be active; if the stale
    // pre-disconnect deadline had leaked through, polling would have stopped.
    await flush(POLL_TIMEOUT_MS - POLL_INTERVAL_MS);
    expect(httpGet.mock.calls.length).toBeGreaterThan(callsAfterReconnectObserved);
  });

  it('surfaces a toast error when connect fails', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.notConnected));
    httpPost.mockRejectedValue(new Error('relay down'));
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useRelayAppConnection(), { wrapper });
    await flush();

    await act(async () => {
      await result.current.connect().catch(() => undefined);
    });

    expect(addError).toHaveBeenCalledTimes(1);
    consoleErrorSpy.mockRestore();
  });

  it('surfaces the relay reason from the response body as the connect toast message', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.notConnected));
    httpPost.mockRejectedValue(
      Object.assign(new Error('Bad Gateway'), { body: { message: 'workspace already bound' } })
    );
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useRelayAppConnection(), { wrapper });
    await flush();

    await act(async () => {
      await result.current.connect().catch(() => undefined);
    });

    expect(addError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'workspace already bound' }),
      expect.any(Object)
    );
    consoleErrorSpy.mockRestore();
  });

  it('surfaces a toast error when disconnect fails', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    httpGet.mockResolvedValue(statusResponse(RELAY_APP_CONNECTION_STATUS.connected));
    httpPost.mockRejectedValue(new Error('relay down'));
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useRelayAppConnection(), { wrapper });
    await flush();

    await act(async () => {
      await result.current.disconnect().catch(() => undefined);
    });

    expect(addError).toHaveBeenCalledTimes(1);
    consoleErrorSpy.mockRestore();
  });

  it('distinguishes a failed status request from confirmed app unavailability', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    httpGet.mockRejectedValue(new Error('relay unavailable'));
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useRelayAppConnection(), { wrapper });

    await flush();

    expect(result.current.hasStatusRequestError).toBe(true);
    expect(result.current.available).toBe(false);
    consoleErrorSpy.mockRestore();
  });

  it('reflects the status query response in the returned state', async () => {
    httpGet.mockResolvedValue(
      statusResponse(RELAY_APP_CONNECTION_STATUS.error, { error: 'workspace already bound' })
    );
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useRelayAppConnection(), { wrapper });

    expect(result.current.isLoading).toBe(true);

    await flush();

    expect(result.current.isLoading).toBe(false);
    expect(result.current.hasStatusRequestError).toBe(false);
    expect(result.current.available).toBe(true);
    expect(result.current.status).toBe(RELAY_APP_CONNECTION_STATUS.error);
    expect(result.current.error).toBe('workspace already bound');
  });
});

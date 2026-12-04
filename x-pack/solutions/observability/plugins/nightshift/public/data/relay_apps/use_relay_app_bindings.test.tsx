/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook, act, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import {
  formatChannelValue,
  RELAY_APP_BINDINGS_QUERY_KEY,
  useAllRelayAppBindings,
  useAvailableChannels,
  useBindChannel,
  useUnbindChannel,
  useUnbindChannels,
} from './use_relay_app_bindings';
import { useKibana } from '../../hooks/use_kibana';

jest.mock('../../hooks/use_kibana', () => ({
  useKibana: jest.fn(),
}));

const mockUseKibana = useKibana as jest.MockedFunction<typeof useKibana>;

const httpGet = jest.fn();
const httpPost = jest.fn();
const addError = jest.fn();
const addSuccess = jest.fn();

const createSetup = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, wrapper };
};

const flush = (ms = 0) => act(() => jest.advanceTimersByTimeAsync(ms));

describe('useAvailableChannels', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseKibana.mockReturnValue({ services: { http: { get: httpGet } } } as any);
  });

  it('fetches the available channels and exposes truncated', async () => {
    httpGet.mockResolvedValue({
      channels: [{ channel: 'C1', displayName: 'alerts' }],
      truncated: true,
    });
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useAvailableChannels(), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(httpGet).toHaveBeenCalledWith(
      '/internal/significant_events/apps/slack/available_channels',
      expect.any(Object)
    );
    expect(result.current).toMatchObject({
      channels: [{ channel: 'C1', displayName: 'alerts' }],
      isTruncated: true,
      isError: false,
    });
  });

  it('reports an error without throwing, so the picker can fall back to an id', async () => {
    httpGet.mockRejectedValue(new Error('boom'));
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useAvailableChannels(), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.channels).toEqual([]);
  });
});

describe('useAllRelayAppBindings', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockUseKibana.mockReturnValue({
      services: { http: { get: httpGet }, notifications: { toasts: { addError } } },
    } as any);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('does not fetch when enabled is false', async () => {
    const { wrapper } = createSetup();
    renderHook(() => useAllRelayAppBindings({ enabled: false }), { wrapper });

    await flush();
    expect(httpGet).not.toHaveBeenCalled();
  });

  it('follows the cursor and returns every connected channel sorted by label', async () => {
    httpGet
      .mockResolvedValueOnce({
        bindings: [
          { channel: 'C2', displayName: 'oncall', status: 'bound_to_self' },
          { status: 'bound_to_self' },
        ],
        nextCursor: 'cursor-2',
      })
      .mockResolvedValueOnce({
        bindings: [{ channel: 'C1', displayName: 'alerts', status: 'bound_to_self' }],
      });
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useAllRelayAppBindings(), { wrapper });

    await flush();
    expect(httpGet).toHaveBeenNthCalledWith(
      2,
      '/internal/significant_events/apps/slack/bindings',
      expect.objectContaining({ query: { perPage: 200, cursor: 'cursor-2' } })
    );
    expect(result.current.bindings).toEqual([
      { channel: 'C1', displayName: 'alerts', status: 'bound_to_self' },
      { channel: 'C2', displayName: 'oncall', status: 'bound_to_self' },
    ]);
    expect(result.current.isComplete).toBe(true);
  });

  it('stops at the page bound and reports the list as incomplete', async () => {
    httpGet.mockResolvedValue({
      bindings: [{ channel: 'C1', status: 'bound_to_self' }],
      nextCursor: 'more',
    });
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useAllRelayAppBindings(), { wrapper });

    await flush();
    expect(httpGet).toHaveBeenCalledTimes(10);
    expect(result.current.isComplete).toBe(false);
  });

  it('reports a load error without a toast', async () => {
    httpGet.mockRejectedValue(new Error('relay error'));
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useAllRelayAppBindings(), { wrapper });

    await flush();
    expect(result.current.isError).toBe(true);
    expect(result.current.bindings).toEqual([]);
    expect(addError).not.toHaveBeenCalled();
  });
});

describe('formatChannelValue', () => {
  const bindings = [
    { channel: 'C1', displayName: 'alerts', status: 'bound_to_self' as const },
    { channel: 'C9', status: 'bound_to_self' as const },
    { channel: 'G7', visibility: 'private' as const, status: 'bound_to_self' as const },
  ];

  it.each([
    ['C1', '#alerts'],
    ['C9', 'C9'],
    ['G7', 'Private · G7'],
    ['#legacy', '#legacy'],
  ])('labels %s as %s', (value, label) => {
    expect(formatChannelValue(value, bindings)).toBe(label);
  });
});

describe('useBindChannel', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockUseKibana.mockReturnValue({
      services: {
        http: { get: httpGet, post: httpPost },
        notifications: { toasts: { addError, addSuccess } },
      },
    } as any);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('POSTs to the bind route and invalidates the bindings query', async () => {
    httpGet.mockResolvedValue({ bindings: [] });
    httpPost.mockResolvedValue({ status: 'bound' });
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useBindChannel(), { wrapper });

    await act(async () => {
      await result.current.bind('C123');
    });

    expect(httpPost).toHaveBeenCalledWith(
      '/internal/significant_events/apps/slack/bindings/C123/bind'
    );
  });

  it('toasts the connected channel by its name', async () => {
    httpPost.mockResolvedValue({ status: 'bound' });
    const { queryClient, wrapper } = createSetup();
    queryClient.setQueryData([...RELAY_APP_BINDINGS_QUERY_KEY, null], {
      bindings: [{ channel: 'C123', displayName: 'general', status: 'bound_to_self' }],
    });
    const { result } = renderHook(() => useBindChannel(), { wrapper });

    await act(async () => {
      await result.current.bind('C123');
    });

    expect(addSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ title: '#general connected' })
    );
  });

  it.each([
    ['private_channel_access_required', 'private_channel_access_required'],
    ['something_new', 'other'],
  ])('exposes a %s rejection as the %s failure instead of a toast', async (sent, expected) => {
    httpPost.mockRejectedValue({
      body: { message: 'Elastic is not in this channel.', attributes: { data: { reason: sent } } },
    });
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useBindChannel(), { wrapper });

    await act(async () => {
      await result.current.bind('C123').catch(() => {});
    });

    await flush();
    expect(result.current.failure).toEqual({
      reason: expected,
      message: 'Elastic is not in this channel.',
    });
    expect(addError).not.toHaveBeenCalled();

    act(() => result.current.clearFailure());
    await flush();
    expect(result.current.failure).toBeUndefined();
  });
});

describe('useUnbindChannel', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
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

  it('POSTs to the unbind route and invalidates the bindings query', async () => {
    httpPost.mockResolvedValue({ status: 'unbound' });
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useUnbindChannel(), { wrapper });

    await act(async () => {
      await result.current.unbind('C123');
    });

    expect(httpPost).toHaveBeenCalledWith(
      '/internal/significant_events/apps/slack/bindings/C123/unbind'
    );
  });

  it('shows an error toast when unbind fails', async () => {
    httpPost.mockRejectedValue(new Error('forbidden'));
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useUnbindChannel(), { wrapper });

    await act(async () => {
      await result.current.unbind('C123').catch(() => {});
    });

    expect(addError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ title: expect.stringContaining('unbind') })
    );
  });

  it('surfaces the relay reason from the response body as the toast message', async () => {
    httpPost.mockRejectedValue(
      Object.assign(new Error('Forbidden'), { body: { message: 'owned by another deployment' } })
    );
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useUnbindChannel(), { wrapper });

    await act(async () => {
      await result.current.unbind('C123').catch(() => {});
    });

    expect(addError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'owned by another deployment' }),
      expect.any(Object)
    );
  });
});

describe('useUnbindChannels', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseKibana.mockReturnValue({
      services: {
        http: { get: httpGet, post: httpPost },
        notifications: { toasts: { addError } },
      },
    } as any);
  });

  it('keeps going after a failure, returns the failed ids and toasts once', async () => {
    httpPost
      .mockResolvedValueOnce({ status: 'unbound' })
      .mockRejectedValueOnce(new Error('forbidden'))
      .mockResolvedValueOnce({ status: 'unbound' });
    const { wrapper } = createSetup();
    const { result } = renderHook(() => useUnbindChannels(), { wrapper });

    let failed: string[] = [];
    await act(async () => {
      failed = await result.current.unbindAll(['C1', 'C2', 'C3']);
    });

    expect(httpPost).toHaveBeenCalledTimes(3);
    expect(failed).toEqual(['C2']);
    expect(addError).toHaveBeenCalledTimes(1);
    expect(addError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ title: 'Failed to disconnect 1 of 3 Slack channels' })
    );
  });
});

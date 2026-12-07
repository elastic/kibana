/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { useCloudBillingUrl } from './use_cloud_billing_url';

let mockCloud: { isCloudEnabled: boolean; getPrivilegedUrls: jest.Mock } | undefined;
jest.mock('./use_kibana', () => ({
  useKibana: () => ({ services: { cloud: mockCloud } }),
}));

const queryClient = new QueryClient();
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);

describe('useCloudBillingUrl', () => {
  beforeEach(() => {
    queryClient.clear();
  });

  it('returns the billing url the cloud plugin provides', async () => {
    mockCloud = {
      isCloudEnabled: true,
      getPrivilegedUrls: jest.fn().mockResolvedValue({ billingUrl: 'https://cloud/billing' }),
    };

    const { result } = renderHook(() => useCloudBillingUrl(), { wrapper });

    await waitFor(() => expect(result.current).toBe('https://cloud/billing'));
  });

  it('caches an absent billing url as a successful lookup and returns undefined', async () => {
    mockCloud = {
      isCloudEnabled: true,
      getPrivilegedUrls: jest.fn().mockResolvedValue({}),
    };

    const { result } = renderHook(() => useCloudBillingUrl(), { wrapper });

    await waitFor(() =>
      expect(queryClient.getQueryState(['context_engine', 'cloud_billing_url'])?.status).toBe(
        'success'
      )
    );
    expect(result.current).toBeUndefined();
    expect(queryClient.getQueryData(['context_engine', 'cloud_billing_url'])).toBeNull();
  });

  it('looks an absent billing url up again once it is stale, and keeps a found one', async () => {
    const getPrivilegedUrls = jest
      .fn()
      .mockResolvedValueOnce({})
      .mockResolvedValue({ billingUrl: 'https://cloud/billing' });
    mockCloud = { isCloudEnabled: true, getPrivilegedUrls };
    const key = ['context_engine', 'cloud_billing_url'];

    const first = renderHook(() => useCloudBillingUrl(), { wrapper });
    await waitFor(() => expect(queryClient.getQueryData(key)).toBeNull());
    first.unmount();
    act(() => {
      queryClient.invalidateQueries(key);
    });
    const second = renderHook(() => useCloudBillingUrl(), { wrapper });
    await waitFor(() => expect(second.result.current).toBe('https://cloud/billing'));
    expect(
      queryClient
        .getQueryCache()
        .find(key)
        ?.isStaleByTime(60 * 60 * 1000)
    ).toBe(false);
  });

  it('does not look anything up outside Cloud', () => {
    mockCloud = { isCloudEnabled: false, getPrivilegedUrls: jest.fn() };

    const { result } = renderHook(() => useCloudBillingUrl(), { wrapper });

    expect(result.current).toBeUndefined();
    expect(mockCloud.getPrivilegedUrls).not.toHaveBeenCalled();
  });
});

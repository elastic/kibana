/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { renderHook, waitFor } from '@testing-library/react';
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

  describe('after the stale time', () => {
    const PAST_STALE_TIME_MS = 61 * 1000;
    let now: number;

    beforeEach(() => {
      now = Date.now();
      jest.spyOn(Date, 'now').mockImplementation(() => now);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('looks an absent billing url up again on the next mount', async () => {
      const getPrivilegedUrls = jest
        .fn()
        .mockResolvedValueOnce({})
        .mockResolvedValue({ billingUrl: 'https://cloud/billing' });
      mockCloud = { isCloudEnabled: true, getPrivilegedUrls };

      const first = renderHook(() => useCloudBillingUrl(), { wrapper });
      await waitFor(() => expect(getPrivilegedUrls).toHaveBeenCalledTimes(1));
      await waitFor(() =>
        expect(queryClient.getQueryData(['context_engine', 'cloud_billing_url'])).toBeNull()
      );
      first.unmount();
      now += PAST_STALE_TIME_MS;

      const second = renderHook(() => useCloudBillingUrl(), { wrapper });

      await waitFor(() => expect(second.result.current).toBe('https://cloud/billing'));
      expect(getPrivilegedUrls).toHaveBeenCalledTimes(2);
    });

    it('does not look a found billing url up again', async () => {
      const getPrivilegedUrls = jest
        .fn()
        .mockResolvedValue({ billingUrl: 'https://cloud/billing' });
      mockCloud = { isCloudEnabled: true, getPrivilegedUrls };

      const first = renderHook(() => useCloudBillingUrl(), { wrapper });
      await waitFor(() => expect(first.result.current).toBe('https://cloud/billing'));
      first.unmount();
      now += PAST_STALE_TIME_MS;

      const second = renderHook(() => useCloudBillingUrl(), { wrapper });

      expect(second.result.current).toBe('https://cloud/billing');
      expect(getPrivilegedUrls).toHaveBeenCalledTimes(1);
    });
  });

  it('does not look anything up outside Cloud', () => {
    mockCloud = { isCloudEnabled: false, getPrivilegedUrls: jest.fn() };

    const { result } = renderHook(() => useCloudBillingUrl(), { wrapper });

    expect(result.current).toBeUndefined();
    expect(mockCloud.getPrivilegedUrls).not.toHaveBeenCalled();
  });
});

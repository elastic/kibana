/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import type { ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import type { DiscoverSharedPublicStart } from '@kbn/discover-shared-plugin/public';
import { ExternalServicesProvider } from '../../../context/external_services';
import { useTailSamplingStatus } from './use_tail_sampling_status';

const getTracesPageHref = jest.fn();
const fetchTailSamplingStatus = jest.fn();

const wrapperWith = (feature?: object) => {
  const discoverShared = {
    features: { registry: { getById: jest.fn(() => feature) } },
  } as unknown as DiscoverSharedPublicStart;
  return ({ children }: { children: ReactNode }) => (
    <ExternalServicesProvider externalServices={{ discoverShared }}>
      {children}
    </ExternalServicesProvider>
  );
};

const feature = {
  id: 'observability-traces-fetch-tail-sampling-status',
  fetchTailSamplingStatus,
  getTracesPageHref,
};

describe('useTailSamplingStatus', () => {
  beforeEach(() => {
    fetchTailSamplingStatus.mockReset();
  });

  it('is off without the external services', () => {
    const { result } = renderHook(() => useTailSamplingStatus());
    expect(result.current.isTailSamplingEnabled).toBe(false);
  });

  it('is off, and asks nothing, while APM has not registered the feature', () => {
    const { result } = renderHook(() => useTailSamplingStatus(), { wrapper: wrapperWith() });
    expect(result.current).toEqual({ isTailSamplingEnabled: false, getTracesPageHref: undefined });
    expect(fetchTailSamplingStatus).not.toHaveBeenCalled();
  });

  it('turns on when APM says tail-based sampling is on, and hands over the traces page address', async () => {
    fetchTailSamplingStatus.mockResolvedValue({ tailSamplingEnabled: true });
    const { result } = renderHook(() => useTailSamplingStatus(), {
      wrapper: wrapperWith(feature),
    });
    await waitFor(() => expect(result.current.isTailSamplingEnabled).toBe(true));
    expect(result.current.getTracesPageHref).toBe(getTracesPageHref);
  });

  it('stays off when APM says it is off', async () => {
    fetchTailSamplingStatus.mockResolvedValue({ tailSamplingEnabled: false });
    const { result } = renderHook(() => useTailSamplingStatus(), {
      wrapper: wrapperWith(feature),
    });
    await waitFor(() => expect(fetchTailSamplingStatus).toHaveBeenCalledTimes(1));
    expect(result.current.isTailSamplingEnabled).toBe(false);
  });

  it('stays off when asking fails, as with a user who cannot read APM', async () => {
    fetchTailSamplingStatus.mockRejectedValue(new Error('403'));
    const { result } = renderHook(() => useTailSamplingStatus(), {
      wrapper: wrapperWith(feature),
    });
    await waitFor(() => expect(fetchTailSamplingStatus).toHaveBeenCalledTimes(1));
    expect(result.current.isTailSamplingEnabled).toBe(false);
  });

  it('aborts the request when it unmounts', async () => {
    let signal: AbortSignal | undefined;
    fetchTailSamplingStatus.mockImplementation((requestSignal: AbortSignal) => {
      signal = requestSignal;
      return new Promise(() => {});
    });
    const { unmount } = renderHook(() => useTailSamplingStatus(), {
      wrapper: wrapperWith(feature),
    });
    await waitFor(() => expect(signal).toBeDefined());
    unmount();
    expect(signal?.aborted).toBe(true);
  });
});

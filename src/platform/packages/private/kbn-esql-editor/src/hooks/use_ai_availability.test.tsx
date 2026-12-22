/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { renderHook, act } from '@testing-library/react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { coreMock } from '@kbn/core/public/mocks';
import { AI_AVAILABILITY_ROUTE } from '@kbn/esql-types';
import { clearAiAvailabilityCache, useAiAvailability } from './use_ai_availability';

describe('useAiAvailability', () => {
  const coreStart = coreMock.createStart();

  const validLicense = {
    status: 'active' as const,
    hasAtLeast: jest.fn().mockReturnValue(true),
  };

  const invalidLicense = {
    status: 'active' as const,
    hasAtLeast: jest.fn().mockReturnValue(false),
  };

  const getLicenseMock = jest.fn();

  const createWrapper =
    (esqlService?: { getLicense: typeof getLicenseMock; isInferenceAvailable?: boolean }) =>
    ({ children }: { children: React.ReactNode }) => (
      <KibanaContextProvider services={{ core: coreStart, esql: esqlService }}>
        <>{children}</>
      </KibanaContextProvider>
    );

  beforeEach(() => {
    jest.clearAllMocks();
    clearAiAvailabilityCache();
    getLicenseMock.mockResolvedValue(validLicense);
    (coreStart.http.get as jest.Mock).mockResolvedValue({ available: true });
  });

  it('should return false when getLicense is not available', () => {
    const { result } = renderHook(() => useAiAvailability(), {
      wrapper: createWrapper(undefined),
    });

    expect(result.current).toBe(false);
    expect(getLicenseMock).not.toHaveBeenCalled();
  });

  it('should return false when inference is unavailable', async () => {
    const { result } = renderHook(() => useAiAvailability(), {
      wrapper: createWrapper({ getLicense: getLicenseMock, isInferenceAvailable: false }),
    });

    await act(async () => {});

    expect(result.current).toBe(false);
    expect(getLicenseMock).not.toHaveBeenCalled();
  });

  it('should return true when license is enterprise and inference is available', async () => {
    const { result } = renderHook(() => useAiAvailability(), {
      wrapper: createWrapper({ getLicense: getLicenseMock, isInferenceAvailable: true }),
    });

    await act(async () => {});

    expect(result.current).toBe(true);
    expect(getLicenseMock).toHaveBeenCalledTimes(1);
    expect(coreStart.http.get).toHaveBeenCalledWith(AI_AVAILABILITY_ROUTE);
  });

  it('should return false when license is not enterprise, without asking whether AI is available', async () => {
    getLicenseMock.mockResolvedValue(invalidLicense);

    const { result } = renderHook(() => useAiAvailability(), {
      wrapper: createWrapper({ getLicense: getLicenseMock, isInferenceAvailable: true }),
    });

    await act(async () => {});

    expect(result.current).toBe(false);
    expect(coreStart.http.get).not.toHaveBeenCalled();
  });

  it('should return false when the user cannot use AI', async () => {
    (coreStart.http.get as jest.Mock).mockResolvedValue({ available: false });

    const { result } = renderHook(() => useAiAvailability(), {
      wrapper: createWrapper({ getLicense: getLicenseMock, isInferenceAvailable: true }),
    });

    await act(async () => {});

    expect(result.current).toBe(false);
  });

  it('should return false when the AI availability request fails, and ask again for the next editor', async () => {
    (coreStart.http.get as jest.Mock).mockRejectedValueOnce(new Error('network error'));
    const wrapper = createWrapper({ getLicense: getLicenseMock, isInferenceAvailable: true });

    const first = renderHook(() => useAiAvailability(), { wrapper });
    await act(async () => {});
    expect(first.result.current).toBe(false);

    const second = renderHook(() => useAiAvailability(), { wrapper });
    await act(async () => {});
    expect(second.result.current).toBe(true);
    expect(coreStart.http.get).toHaveBeenCalledTimes(2);
  });

  it('keeps an unavailable answer for the next editor', async () => {
    (coreStart.http.get as jest.Mock).mockResolvedValue({ available: false });
    const wrapper = createWrapper({ getLicense: getLicenseMock, isInferenceAvailable: true });

    renderHook(() => useAiAvailability(), { wrapper });
    await act(async () => {});
    const second = renderHook(() => useAiAvailability(), { wrapper });
    await act(async () => {});

    expect(second.result.current).toBe(false);
    expect(coreStart.http.get).toHaveBeenCalledTimes(1);
  });

  it('reuses the result for the next editor', async () => {
    const wrapper = createWrapper({ getLicense: getLicenseMock, isInferenceAvailable: true });
    const first = renderHook(() => useAiAvailability(), { wrapper });

    await act(async () => {});
    expect(first.result.current).toBe(true);

    const second = renderHook(() => useAiAvailability(), { wrapper });
    expect(second.result.current).toBe(true);
    expect(getLicenseMock).toHaveBeenCalledTimes(1);
    expect(coreStart.http.get).toHaveBeenCalledTimes(1);
  });
});

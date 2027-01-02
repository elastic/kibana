/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';

import {
  AWS_IDENTITY_FEDERATION_ENABLED_FLAG,
  AZURE_IDENTITY_FEDERATION_ENABLED_FLAG,
} from '../../common/constants/cloud_connector';

import { useStartServices } from './use_core';
import { useDisabledIdentityFederationProviders } from './use_disabled_identity_federation_providers';

jest.mock('./use_core');

const mockUseStartServices = useStartServices as jest.MockedFunction<typeof useStartServices>;

describe('useDisabledIdentityFederationProviders', () => {
  let flags: Record<string, boolean>;
  const useBooleanValue = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    flags = {
      [AWS_IDENTITY_FEDERATION_ENABLED_FLAG]: true,
      [AZURE_IDENTITY_FEDERATION_ENABLED_FLAG]: true,
    };
    useBooleanValue.mockImplementation((flag: string) => flags[flag]);
    mockUseStartServices.mockReturnValue({ featureFlags: { useBooleanValue } } as any);
  });

  it('reads AWS with an enabled fallback and Azure with a disabled fallback', () => {
    renderHook(() => useDisabledIdentityFederationProviders());
    expect(useBooleanValue).toHaveBeenCalledWith(AWS_IDENTITY_FEDERATION_ENABLED_FLAG, true);
    expect(useBooleanValue).toHaveBeenCalledWith(AZURE_IDENTITY_FEDERATION_ENABLED_FLAG, false);
  });

  it('disables nothing while the flags are on', () => {
    const { result } = renderHook(() => useDisabledIdentityFederationProviders());
    expect(result.current).toEqual([]);
  });

  it('disables aws when the flag is off', () => {
    flags[AWS_IDENTITY_FEDERATION_ENABLED_FLAG] = false;
    const { result } = renderHook(() => useDisabledIdentityFederationProviders());
    expect(result.current).toEqual(['aws']);
  });

  it('disables only azure when the Azure flag is off', () => {
    flags[AZURE_IDENTITY_FEDERATION_ENABLED_FLAG] = false;
    const { result } = renderHook(() => useDisabledIdentityFederationProviders());
    expect(result.current).toEqual(['azure']);
  });

  it('disables both providers when both flags are off', () => {
    flags[AWS_IDENTITY_FEDERATION_ENABLED_FLAG] = false;
    flags[AZURE_IDENTITY_FEDERATION_ENABLED_FLAG] = false;
    const { result } = renderHook(() => useDisabledIdentityFederationProviders());
    expect(result.current).toEqual(['aws', 'azure']);
  });

  it('keeps the same reference across re-renders while the flags do not change', () => {
    const { result, rerender } = renderHook(() => useDisabledIdentityFederationProviders());
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });

  it('returns the new providers when a flag flips', () => {
    const { result, rerender } = renderHook(() => useDisabledIdentityFederationProviders());
    expect(result.current).toEqual([]);

    flags[AWS_IDENTITY_FEDERATION_ENABLED_FLAG] = false;
    rerender();
    expect(result.current).toEqual(['aws']);

    flags[AWS_IDENTITY_FEDERATION_ENABLED_FLAG] = true;
    flags[AZURE_IDENTITY_FEDERATION_ENABLED_FLAG] = false;
    rerender();
    expect(result.current).toEqual(['azure']);
  });
});

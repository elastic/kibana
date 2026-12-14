/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, act } from '@testing-library/react';
import { BehaviorSubject, Subject } from 'rxjs';

import {
  AWS_IDENTITY_FEDERATION_ENABLED_FLAG,
  AZURE_IDENTITY_FEDERATION_ENABLED_FLAG,
} from '../../common/constants/cloud_connector';

import { useStartServices } from './use_core';
import { useDisabledIdentityFederationProviders } from './use_disabled_identity_federation_providers';

jest.mock('./use_core');

const mockUseStartServices = useStartServices as jest.MockedFunction<typeof useStartServices>;

describe('useDisabledIdentityFederationProviders', () => {
  let awsFlag$: BehaviorSubject<boolean>;
  let azureFlag$: BehaviorSubject<boolean>;
  const getBooleanValue$ = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    awsFlag$ = new BehaviorSubject<boolean>(true);
    azureFlag$ = new BehaviorSubject<boolean>(true);
    getBooleanValue$.mockImplementation((flag: string) =>
      (flag === AZURE_IDENTITY_FEDERATION_ENABLED_FLAG ? azureFlag$ : awsFlag$).asObservable()
    );
    mockUseStartServices.mockReturnValue({ featureFlags: { getBooleanValue$ } } as any);
  });

  // TEMP: the Azure fallback is true only for the QA test of elastic/kibana#311040.
  it('subscribes with an enabled fallback for AWS and Azure', () => {
    renderHook(() => useDisabledIdentityFederationProviders());
    expect(getBooleanValue$).toHaveBeenCalledWith(AWS_IDENTITY_FEDERATION_ENABLED_FLAG, true);
    expect(getBooleanValue$).toHaveBeenCalledWith(AZURE_IDENTITY_FEDERATION_ENABLED_FLAG, true);
  });

  it('enables azure until the Azure flag emits', () => {
    const pendingAzureFlag$ = new Subject<boolean>();
    getBooleanValue$.mockImplementation((flag: string) =>
      (flag === AZURE_IDENTITY_FEDERATION_ENABLED_FLAG
        ? pendingAzureFlag$
        : awsFlag$
      ).asObservable()
    );
    const { result } = renderHook(() => useDisabledIdentityFederationProviders());
    expect(result.current).toEqual([]);

    act(() => pendingAzureFlag$.next(false));
    expect(result.current).toEqual(['azure']);
  });

  it('disables nothing while the flags are on', () => {
    const { result } = renderHook(() => useDisabledIdentityFederationProviders());
    expect(result.current).toEqual([]);
  });

  it('disables aws when the flag is off', () => {
    awsFlag$.next(false);
    const { result } = renderHook(() => useDisabledIdentityFederationProviders());
    expect(result.current).toEqual(['aws']);
  });

  it('disables only azure when the Azure flag is off', () => {
    azureFlag$.next(false);
    const { result } = renderHook(() => useDisabledIdentityFederationProviders());
    expect(result.current).toEqual(['azure']);
  });

  it('disables both providers when both flags are off', () => {
    awsFlag$.next(false);
    azureFlag$.next(false);
    const { result } = renderHook(() => useDisabledIdentityFederationProviders());
    expect(result.current).toEqual(['aws', 'azure']);
  });

  it('keeps the same reference across re-renders while the flags do not change', () => {
    const { result, rerender } = renderHook(() => useDisabledIdentityFederationProviders());
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });

  it('reacts to a LaunchDarkly flip without re-rendering from the parent', () => {
    const { result } = renderHook(() => useDisabledIdentityFederationProviders());
    expect(result.current).toEqual([]);

    act(() => awsFlag$.next(false));
    expect(result.current).toEqual(['aws']);

    act(() => awsFlag$.next(true));
    expect(result.current).toEqual([]);

    act(() => azureFlag$.next(false));
    expect(result.current).toEqual(['azure']);
  });

  it('subscribes once per flag across re-renders', () => {
    const { rerender } = renderHook(() => useDisabledIdentityFederationProviders());
    rerender();
    rerender();
    expect(getBooleanValue$).toHaveBeenCalledTimes(2);
  });
});

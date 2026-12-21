/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';

import { ENABLE_PORTABLE_ADD_INTEGRATIONS_FLAG } from '../../common/constants';

import { useStartServices } from '.';

import { usePortableAddIntegrationsEnabled } from './use_portable_add_integrations_enabled';

jest.mock('./use_core');

const mockedUseStartServices = jest.mocked(useStartServices);

describe('usePortableAddIntegrationsEnabled', () => {
  it.each([true, false])('returns %s from the feature flag', (flagValue) => {
    const useBooleanValue = jest.fn().mockReturnValue(flagValue);
    mockedUseStartServices.mockReturnValue({ featureFlags: { useBooleanValue } } as any);

    const { result } = renderHook(() => usePortableAddIntegrationsEnabled());

    expect(result.current).toBe(flagValue);
    expect(useBooleanValue).toHaveBeenCalledWith(ENABLE_PORTABLE_ADD_INTEGRATIONS_FLAG, false);
  });
});

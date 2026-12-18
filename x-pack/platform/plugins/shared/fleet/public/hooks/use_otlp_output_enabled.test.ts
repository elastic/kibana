/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';

import { ENABLE_OTLP_OUTPUT_FLAG } from '../../common/constants';

import { useStartServices } from '.';

import { useOtlpOutputEnabled } from './use_otlp_output_enabled';

jest.mock('./use_core');

const mockedUseStartServices = jest.mocked(useStartServices);

describe('useOtlpOutputEnabled', () => {
  const mockFlag = (value: boolean) => {
    const useBooleanValue = jest.fn().mockReturnValue(value);
    mockedUseStartServices.mockReturnValue({ featureFlags: { useBooleanValue } } as any);
    return useBooleanValue;
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reads the OTLP output flag with a fallback of true', () => {
    const useBooleanValue = mockFlag(true);

    const { result } = renderHook(() => useOtlpOutputEnabled());

    expect(useBooleanValue).toHaveBeenCalledWith(ENABLE_OTLP_OUTPUT_FLAG, true);
    expect(result.current).toBe(true);
  });

  it('returns false when the flag is turned off', () => {
    mockFlag(false);

    const { result } = renderHook(() => useOtlpOutputEnabled());

    expect(result.current).toBe(false);
  });
});

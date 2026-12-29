/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';

import { ENABLE_AGENT_LIST_OVERVIEW_FLAG } from '../../common/constants';

import { useStartServices } from '.';

import { useAgentListOverview } from './use_agent_list_overview';

jest.mock('./use_core');

const mockedUseStartServices = jest.mocked(useStartServices);

describe('useAgentListOverview', () => {
  const useBooleanValue = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockedUseStartServices.mockReturnValue({ featureFlags: { useBooleanValue } } as any);
  });

  it.each([true, false])('returns the flag value when it is %s', (flagValue) => {
    useBooleanValue.mockReturnValue(flagValue);

    const { result } = renderHook(() => useAgentListOverview());

    expect(result.current.isAgentListOverviewEnabled).toBe(flagValue);
  });

  it('reads the flag with a fallback of false', () => {
    useBooleanValue.mockReturnValue(false);

    renderHook(() => useAgentListOverview());

    expect(useBooleanValue).toHaveBeenCalledWith(ENABLE_AGENT_LIST_OVERVIEW_FLAG, false);
  });
});

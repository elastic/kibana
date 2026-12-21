/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { useOverviewKuery } from '../../../hooks/use_overview_search';
import { useQueryParam } from '../../../hooks/use_query_param';
import { useUpdateUrlQuery } from '../../../hooks/use_update_url_query';
import { useMobileKuery } from './use_mobile_kuery';

jest.mock('../../../hooks/use_overview_search');
jest.mock('../../../hooks/use_query_param');
jest.mock('../../../hooks/use_update_url_query');

const setOverviewKuery = jest.fn();
const updateUrlQuery = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(useOverviewKuery)
    .mockReturnValue({ kuery: 'os.name : "iOS"', setKuery: setOverviewKuery });
  const values: Record<string, string> = {
    sessionsKuery: 'maya',
    crashesKuery: 'kind : "crash"',
    networkKuery: 'host : "api.example.com"',
  };
  jest.mocked(useQueryParam).mockImplementation((key) => ({
    value: values[key],
    setValue: jest.fn(),
  }));
  jest.mocked(useUpdateUrlQuery).mockReturnValue(updateUrlQuery);
});

describe('useMobileKuery', () => {
  it.each(['overview', 'alerts'] as const)("reads and sets the URL's kuery on %s", (tab) => {
    const { result } = renderHook(() => useMobileKuery(tab));

    expect(result.current).toEqual({ kuery: 'os.name : "iOS"', setKuery: setOverviewKuery });
  });

  it('reads the Sessions tab its own sessionsKuery, apart from the Overview whole-value terms', () => {
    const { result } = renderHook(() => useMobileKuery('sessions'));

    expect(result.current.kuery).toBe('maya');
    expect(useQueryParam).toHaveBeenCalledWith('sessionsKuery');
    result.current.setKuery('  iphone and crash_count >= 1 ');
    expect(updateUrlQuery).toHaveBeenLastCalledWith({
      sessionsKuery: 'iphone and crash_count >= 1',
    });
    result.current.setKuery('  ');
    expect(updateUrlQuery).toHaveBeenLastCalledWith({ sessionsKuery: undefined });
    expect(setOverviewKuery).not.toHaveBeenCalled();
  });

  it('reads the Crashes tab its own crashesKuery, set trimmed and removed when empty', () => {
    const { result } = renderHook(() => useMobileKuery('crashes'));

    expect(result.current.kuery).toBe('kind : "crash"');
    expect(useQueryParam).toHaveBeenCalledWith('crashesKuery');
    result.current.setKuery('  release : "1.0.0" ');
    expect(updateUrlQuery).toHaveBeenLastCalledWith({ crashesKuery: 'release : "1.0.0"' });
    result.current.setKuery('  ');
    expect(updateUrlQuery).toHaveBeenLastCalledWith({ crashesKuery: undefined });
    expect(setOverviewKuery).not.toHaveBeenCalled();
  });

  it('reads the Network tab its own networkKuery, set trimmed and removed when empty', () => {
    const { result } = renderHook(() => useMobileKuery('network'));

    expect(result.current.kuery).toBe('host : "api.example.com"');
    expect(useQueryParam).toHaveBeenCalledWith('networkKuery');
    result.current.setKuery('  host : "cdn.example.com" ');
    expect(updateUrlQuery).toHaveBeenLastCalledWith({ networkKuery: 'host : "cdn.example.com"' });
    result.current.setKuery('  ');
    expect(updateUrlQuery).toHaveBeenLastCalledWith({ networkKuery: undefined });
    expect(setOverviewKuery).not.toHaveBeenCalled();
  });
});

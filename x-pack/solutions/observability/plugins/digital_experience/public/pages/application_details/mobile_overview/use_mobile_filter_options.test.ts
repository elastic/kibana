/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import type { MobileFilterOptions } from '../../../../common/types/mobile';
import { useApiClient } from '../../../hooks/use_api_client';
import { useMobileFilterOptions } from './use_mobile_filter_options';
import { useMobileFiltersQuery } from './use_mobile_filters_query';

jest.mock('../../../hooks/use_api_client');
jest.mock('./use_mobile_filters_query');

const OPTIONS: MobileFilterOptions = {
  release: [{ key: '2.0.0', count: 3 }],
  os: [{ key: 'iOS', count: 3 }],
  osVersion: [],
  device: [],
  network: [],
  country: [],
};

const fetch = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(useApiClient)
    .mockReturnValue({ fetch } as unknown as ReturnType<typeof useApiClient>);
  const toQuery = () => ({ start: 'now-1d', end: 'now', kuery: 'os.name : "iOS"' });
  jest.mocked(useMobileFiltersQuery).mockReturnValue({
    toQuery,
    key: 'key',
  } as unknown as ReturnType<typeof useMobileFiltersQuery>);
});

describe('useMobileFilterOptions', () => {
  it('says why the options failed to load, and loads them on retry', async () => {
    fetch.mockRejectedValueOnce(new Error('Request timed out'));
    const { result } = renderHook(() => useMobileFilterOptions('shop-mobile'));

    await waitFor(() => expect(result.current.error?.message).toBe('Request timed out'));
    expect(result.current.options).toBeUndefined();

    fetch.mockResolvedValueOnce({ options: OPTIONS });
    act(() => result.current.refresh());

    await waitFor(() => expect(result.current.options).toEqual(OPTIONS));
    expect(result.current.error).toBeUndefined();
  });

  it('says a refresh failed after options loaded, rather than keeping those of other filters', async () => {
    fetch.mockResolvedValueOnce({ options: OPTIONS });
    const { result } = renderHook(() => useMobileFilterOptions('shop-mobile'));
    await waitFor(() => expect(result.current.options).toEqual(OPTIONS));

    fetch.mockRejectedValueOnce(new Error('Request timed out'));
    act(() => result.current.refresh());

    await waitFor(() => expect(result.current.error?.message).toBe('Request timed out'));
    expect(result.current.options).toBeUndefined();
  });

  it("sends the Overview's KQL query, unless the tab has its own on other fields", async () => {
    fetch.mockResolvedValue({ options: OPTIONS });
    const withKuery = renderHook(() => useMobileFilterOptions('shop-mobile'));
    await waitFor(() => expect(withKuery.result.current.options).toEqual(OPTIONS));
    expect(fetch.mock.calls[0][1].params.query).toEqual({
      start: 'now-1d',
      end: 'now',
      kuery: 'os.name : "iOS"',
    });

    const withoutKuery = renderHook(() =>
      useMobileFilterOptions('shop-mobile', { withKuery: false })
    );
    await waitFor(() => expect(withoutKuery.result.current.options).toEqual(OPTIONS));
    expect(fetch.mock.calls[1][1].params.query).toEqual({ start: 'now-1d', end: 'now' });
  });
});

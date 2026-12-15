/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, waitFor } from '@testing-library/react';
import type { MobileRequestFilterOptionsResponse } from '../../../../common/types/network';
import { useApiClient } from '../../../hooks/use_api_client';
import { useMobileFiltersQuery } from '../mobile_overview/use_mobile_filters_query';
import { useMobileRequestFilterOptions } from './use_mobile_request_filter_options';

jest.mock('../../../hooks/use_api_client');
jest.mock('../../../hooks/use_formatters', () => ({
  useFormatters: () => ({ timeZone: 'America/Los_Angeles' }),
}));
jest.mock('../mobile_overview/use_mobile_filters_query');

const RESPONSE: MobileRequestFilterOptionsResponse = {
  options: {
    release: [],
    os: [],
    osVersion: [],
    device: [],
    network: [{ key: 'wifi', count: 30 }],
    country: [{ key: 'FR', count: 30 }],
  },
  environments: ['production'],
};

const fetch = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(useApiClient)
    .mockReturnValue({ fetch } as unknown as ReturnType<typeof useApiClient>);
  jest.mocked(useMobileFiltersQuery).mockReturnValue({
    toQuery: () => ({ start: 'now-1d', end: 'now', kuery: 'attributes.url.path : "/api"' }),
    key: 'key',
  });
});

describe('useMobileRequestFilterOptions', () => {
  it("reads the options and environments of the Network tab's requests, with its KQL query", async () => {
    fetch.mockResolvedValue(RESPONSE);

    const { result } = renderHook(() => useMobileRequestFilterOptions('shop-mobile'));

    await waitFor(() => expect(result.current.options).toEqual(RESPONSE.options));
    expect(result.current.environments).toEqual(['production']);
    expect(useMobileFiltersQuery).toHaveBeenCalledWith({
      timeZone: 'America/Los_Angeles',
      tab: 'network',
    });
    expect(fetch).toHaveBeenCalledWith(
      'GET /internal/digital_experience/mobile_applications/{serviceName}/network/filter_options',
      expect.objectContaining({
        params: {
          path: { serviceName: 'shop-mobile' },
          query: { start: 'now-1d', end: 'now', kuery: 'attributes.url.path : "/api"' },
        },
      })
    );
  });

  it('reports why the options failed, without the last ones', async () => {
    fetch.mockRejectedValue(new Error('Request timed out'));

    const { result } = renderHook(() => useMobileRequestFilterOptions('shop-mobile'));

    await waitFor(() => expect(result.current.error?.message).toBe('Request timed out'));
    expect(result.current.options).toBeUndefined();
    expect(result.current.environments).toBeUndefined();
  });
});

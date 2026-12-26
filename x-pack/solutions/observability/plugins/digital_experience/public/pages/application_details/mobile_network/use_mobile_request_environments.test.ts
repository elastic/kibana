/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, waitFor } from '@testing-library/react';
import { useApiClient } from '../../../hooks/use_api_client';
import { useTimeRange } from '../../../hooks/use_time_range';
import { useMobileRequestEnvironments } from './use_mobile_request_environments';

jest.mock('../../../hooks/use_api_client');
jest.mock('../../../hooks/use_time_range');

const fetch = jest.fn();
const TIME_RANGE = { rangeFrom: '2026-01-01T00:00:00.000Z', rangeTo: '2026-01-02T00:00:00.000Z' };

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(useApiClient)
    .mockReturnValue({ fetch } as unknown as ReturnType<typeof useApiClient>);
  jest.mocked(useTimeRange).mockReturnValue({
    timeRange: TIME_RANGE,
    isTimeRangeInUrl: true,
    setTimeRange: jest.fn(),
  });
});

describe('useMobileRequestEnvironments', () => {
  it("reads the Network tab's environments over the time range alone", async () => {
    fetch.mockResolvedValue({ environments: ['production', 'staging'] });

    const { result } = renderHook(() => useMobileRequestEnvironments('shop-mobile'));

    await waitFor(() => expect(result.current.environments).toEqual(['production', 'staging']));
    expect(fetch).toHaveBeenCalledWith(
      'GET /internal/digital_experience/mobile_applications/{serviceName}/network/environments',
      expect.objectContaining({
        params: {
          path: { serviceName: 'shop-mobile' },
          query: { start: TIME_RANGE.rangeFrom, end: TIME_RANGE.rangeTo },
        },
      })
    );
  });

  it('reports why the environments failed, without the last ones', async () => {
    fetch.mockRejectedValue(new Error('Request timed out'));

    const { result } = renderHook(() => useMobileRequestEnvironments('shop-mobile'));

    await waitFor(() => expect(result.current.error?.message).toBe('Request timed out'));
    expect(result.current.environments).toBeUndefined();
  });
});

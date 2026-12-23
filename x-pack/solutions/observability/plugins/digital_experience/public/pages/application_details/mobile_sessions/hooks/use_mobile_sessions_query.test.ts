/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { useDigitalExperienceParams } from '../../../../hooks/use_digital_experience_params';
import { useUpdateUrlQuery } from '../../../../hooks/use_update_url_query';
import { useMobileSessionsQuery } from './use_mobile_sessions_query';

jest.mock('../../../../hooks/use_digital_experience_params');
jest.mock('../../../../hooks/use_update_url_query');

const updateUrlQuery = jest.fn();

const withUrlQuery = (query: Record<string, string | number | undefined>) =>
  jest.mocked(useDigitalExperienceParams).mockReturnValue({
    path: { serviceName: 'shop-mobile' },
    query,
  } as unknown as ReturnType<typeof useDigitalExperienceParams>);

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useUpdateUrlQuery).mockReturnValue(updateUrlQuery);
  withUrlQuery({});
});

describe('useMobileSessionsQuery experience', () => {
  it('has no rating filter until one is picked', () => {
    const { result } = renderHook(() => useMobileSessionsQuery());

    expect(result.current.state.experience).toBeUndefined();
    expect(result.current.state.hasActiveListFilters).toBe(false);
  });

  it('reads the rating from the URL, and counts it as a filter of the list', () => {
    withUrlQuery({ experience: 'frustrated' });

    const { result } = renderHook(() => useMobileSessionsQuery());

    expect(result.current.state.experience).toBe('frustrated');
    expect(result.current.state.hasActiveListFilters).toBe(true);
  });

  it('sets the rating in the URL and starts over at the first page', () => {
    const { result } = renderHook(() => useMobileSessionsQuery());

    act(() => result.current.setExperience('tolerating'));
    expect(updateUrlQuery).toHaveBeenLastCalledWith({ experience: 'tolerating', page: undefined });

    act(() => result.current.setExperience(undefined));
    expect(updateUrlQuery).toHaveBeenLastCalledWith({ experience: undefined, page: undefined });
  });

  it('drops the rating with the other filters of the list', () => {
    withUrlQuery({ experience: 'good', duration: 'over-5m', withCrashes: 'true' });
    const { result } = renderHook(() => useMobileSessionsQuery());

    act(() => result.current.clearListFilters());

    expect(updateUrlQuery).toHaveBeenLastCalledWith(
      expect.objectContaining({ experience: undefined, duration: undefined, page: undefined })
    );
  });
});

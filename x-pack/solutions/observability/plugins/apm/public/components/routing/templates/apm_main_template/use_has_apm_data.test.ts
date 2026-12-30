/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import * as useFetcherModule from '../../../../hooks/use_fetcher';
import { useHasApmData } from './use_has_apm_data';

const { FETCH_STATUS } = useFetcherModule;

const mockHasDataResponse = (
  status: useFetcherModule.FETCH_STATUS,
  data?: { hasData: boolean }
) => {
  jest.spyOn(useFetcherModule, 'useFetcher').mockReturnValue({ data, status, refetch: jest.fn() });
};

describe('useHasApmData', () => {
  // A single test because the last answer is kept for as long as the module is loaded
  it('only reports checking until the first answer, then remembers it across mounts', () => {
    mockHasDataResponse(FETCH_STATUS.NOT_INITIATED);
    const firstMount = renderHook(() => useHasApmData());
    expect(firstMount.result.current).toEqual({
      hasApmData: undefined,
      isCheckingApmData: true,
    });

    mockHasDataResponse(FETCH_STATUS.LOADING);
    firstMount.rerender();
    expect(firstMount.result.current).toEqual({
      hasApmData: undefined,
      isCheckingApmData: true,
    });

    mockHasDataResponse(FETCH_STATUS.FAILURE);
    firstMount.rerender();
    expect(firstMount.result.current).toEqual({
      hasApmData: undefined,
      isCheckingApmData: false,
    });

    mockHasDataResponse(FETCH_STATUS.SUCCESS, { hasData: true });
    firstMount.rerender();
    expect(firstMount.result.current).toEqual({
      hasApmData: true,
      isCheckingApmData: false,
    });
    firstMount.unmount();

    mockHasDataResponse(FETCH_STATUS.LOADING);
    const secondMount = renderHook(() => useHasApmData());
    expect(secondMount.result.current).toEqual({
      hasApmData: true,
      isCheckingApmData: false,
    });

    // A failed check keeps the "has data" answer, so the no data page isn't shown by mistake
    mockHasDataResponse(FETCH_STATUS.FAILURE);
    secondMount.rerender();
    expect(secondMount.result.current).toEqual({
      hasApmData: true,
      isCheckingApmData: false,
    });

    mockHasDataResponse(FETCH_STATUS.SUCCESS, { hasData: false });
    secondMount.rerender();
    expect(secondMount.result.current).toEqual({
      hasApmData: false,
      isCheckingApmData: false,
    });
    secondMount.unmount();

    mockHasDataResponse(FETCH_STATUS.LOADING);
    const thirdMount = renderHook(() => useHasApmData());
    expect(thirdMount.result.current).toEqual({
      hasApmData: false,
      isCheckingApmData: false,
    });

    // A failed check forgets the "no data" answer, because data may have arrived since
    mockHasDataResponse(FETCH_STATUS.FAILURE);
    thirdMount.rerender();
    expect(thirdMount.result.current).toEqual({
      hasApmData: undefined,
      isCheckingApmData: false,
    });
  });
});

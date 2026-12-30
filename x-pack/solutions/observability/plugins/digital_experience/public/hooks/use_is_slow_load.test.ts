/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { useIsSlowLoad } from './use_is_slow_load';

const DELAY_MS = 3000;

describe('useIsSlowLoad', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const renderLoad = (isLoading: boolean) =>
    renderHook(({ loading }) => useIsSlowLoad(loading, DELAY_MS), {
      initialProps: { loading: isLoading },
    });

  it('says a load is slow only once it has lasted the delay', () => {
    const { result } = renderLoad(true);

    act(() => jest.advanceTimersByTime(DELAY_MS - 1));
    expect(result.current).toBe(false);

    act(() => jest.advanceTimersByTime(1));
    expect(result.current).toBe(true);
  });

  it('is not slow once the load ends, and starts over on the next load', () => {
    const { result, rerender } = renderLoad(true);
    act(() => jest.advanceTimersByTime(DELAY_MS));

    rerender({ loading: false });
    expect(result.current).toBe(false);

    rerender({ loading: true });
    expect(result.current).toBe(false);
    act(() => jest.advanceTimersByTime(DELAY_MS));
    expect(result.current).toBe(true);
  });

  it('never says a load that ends before the delay is slow', () => {
    const { result, rerender } = renderLoad(true);
    act(() => jest.advanceTimersByTime(DELAY_MS / 2));

    rerender({ loading: false });
    act(() => jest.advanceTimersByTime(DELAY_MS));
    expect(result.current).toBe(false);
  });

  it('starts over for a request that replaces the loading one, without showing the last one', () => {
    const { result, rerender } = renderHook(
      ({ requestKey }) => useIsSlowLoad(true, DELAY_MS, requestKey),
      { initialProps: { requestKey: 'kuery-a' } }
    );
    act(() => jest.advanceTimersByTime(DELAY_MS - 100));

    rerender({ requestKey: 'kuery-b' });
    act(() => jest.advanceTimersByTime(100));
    expect(result.current).toBe(false);

    act(() => jest.advanceTimersByTime(DELAY_MS - 100));
    expect(result.current).toBe(true);

    rerender({ requestKey: 'kuery-c' });
    expect(result.current).toBe(false);
  });

  it('starts over for a request back to a query that was slow before, without a load ending', () => {
    const { result, rerender } = renderHook(
      ({ requestKey }) => useIsSlowLoad(true, DELAY_MS, requestKey),
      { initialProps: { requestKey: 'kuery-a' } }
    );
    act(() => jest.advanceTimersByTime(DELAY_MS));
    expect(result.current).toBe(true);

    rerender({ requestKey: 'kuery-b' });
    act(() => jest.advanceTimersByTime(DELAY_MS / 2));
    rerender({ requestKey: 'kuery-a' });
    expect(result.current).toBe(false);

    act(() => jest.advanceTimersByTime(DELAY_MS - 1));
    expect(result.current).toBe(false);
    act(() => jest.advanceTimersByTime(1));
    expect(result.current).toBe(true);
  });
});

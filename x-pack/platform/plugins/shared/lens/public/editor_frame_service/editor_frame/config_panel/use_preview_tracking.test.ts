/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { usePreviewTracking } from './use_preview_tracking';

const deferred = () => {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

describe('usePreviewTracking', () => {
  it('starts loading, as the initial request is sent on mount', () => {
    const { result } = renderHook(() => usePreviewTracking());

    expect(result.current.isLoading).toBe(true);
  });

  it('stops loading once the tracked request finishes', async () => {
    const { result } = renderHook(() => usePreviewTracking());

    await act(async () => {
      await result.current.track(async () => undefined);
    });

    expect(result.current.isLoading).toBe(false);
  });

  it('stays loading until every overlapping request has finished', async () => {
    const { result } = renderHook(() => usePreviewTracking());
    const first = deferred();
    const second = deferred();
    let firstDone: Promise<void> = Promise.resolve();

    act(() => {
      firstDone = result.current.track(() => first.promise);
      void result.current.track(() => second.promise);
    });
    await act(async () => {
      first.resolve();
      await firstDone;
    });

    expect(result.current.isLoading).toBe(true);

    await act(async () => {
      second.resolve();
      await second.promise;
    });

    expect(result.current.isLoading).toBe(false);
  });

  it('stops loading early when the request settles, and only counts it once', async () => {
    const { result } = renderHook(() => usePreviewTracking());
    const request = deferred();
    const other = deferred();

    act(() => {
      void result.current.track(async (settle) => {
        settle();
        settle();
        await request.promise;
      });
    });

    expect(result.current.isLoading).toBe(false);

    act(() => {
      void result.current.track(() => other.promise);
    });
    await act(async () => {
      request.resolve();
      await request.promise;
    });

    expect(result.current.isLoading).toBe(true);

    await act(async () => {
      other.resolve();
      await other.promise;
    });
  });

  it('stops loading when the request fails', async () => {
    const { result } = renderHook(() => usePreviewTracking());

    await act(async () => {
      await result.current.track(() => Promise.reject(new Error('boom'))).catch(() => undefined);
    });

    expect(result.current.isLoading).toBe(false);
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, waitFor } from '@testing-library/react';
import { Observable, Subject } from 'rxjs';

import { asSpaceId } from '@kbn/core-spaces-common';

import { renderHookWithQueryClient } from './render_hook_with_query_client.mock';
import { useSpacesInfo } from './use_spaces_info';
import type { Space } from '../../../common';
import { spacesManagerMock } from '../../spaces_manager/spaces_manager.mock';

const createSpace = (overrides: Partial<Omit<Space, 'id'>> & { id?: string } = {}): Space => {
  const { id = 'test-space', ...rest } = overrides;
  return {
    id: asSpaceId(id),
    name: 'Test Space',
    disabledFeatures: [],
    ...rest,
  };
};

describe('useSpacesInfo', () => {
  it('subscribes to onActiveSpaceChange$ only once across initial load and refetches', async () => {
    const activeSpace$ = new Subject<Space>();
    let subscribeCount = 0;
    let unsubscribeCount = 0;

    const tracked$ = new Observable<Space>((subscriber) => {
      subscribeCount += 1;
      const sub = activeSpace$.subscribe(subscriber);
      return () => {
        unsubscribeCount += 1;
        sub.unsubscribe();
      };
    });

    const spaceA = createSpace({ id: 'alpha', name: 'Alpha' });
    const spaceB = createSpace({ id: 'beta', name: 'Beta' });

    const spacesManager = spacesManagerMock.create();
    spacesManager.getSpaces.mockResolvedValueOnce([spaceA]).mockResolvedValueOnce([spaceA, spaceB]);
    Object.defineProperty(spacesManager, 'onActiveSpaceChange$', {
      get: () => tracked$,
    });

    const { result, unmount } = renderHookWithQueryClient(() => useSpacesInfo(spacesManager));

    await waitFor(() => {
      expect(result.current.spaces).toEqual([spaceA]);
    });

    await act(async () => {
      await result.current.refetch();
    });

    await waitFor(() => {
      expect(result.current.spaces).toEqual([spaceA, spaceB]);
    });

    expect(subscribeCount).toBe(1);
    expect(unsubscribeCount).toBe(0);

    unmount();
    expect(unsubscribeCount).toBe(1);
  });

  it('appends an emitted active space to the cache when it does not exist without refetching', async () => {
    const activeSpace$ = new Subject<Space>();
    const spaceA = createSpace({ id: 'alpha', name: 'Alpha' });
    const spaceB = createSpace({ id: 'beta', name: 'Beta' });

    const spacesManager = spacesManagerMock.create();
    spacesManager.getSpaces.mockResolvedValue([spaceA]);
    Object.defineProperty(spacesManager, 'onActiveSpaceChange$', {
      get: () => activeSpace$.asObservable(),
    });

    const { result } = renderHookWithQueryClient(() => useSpacesInfo(spacesManager));

    await waitFor(() => {
      expect(result.current.spaces).toEqual([spaceA]);
    });

    act(() => {
      activeSpace$.next(spaceB);
    });

    await waitFor(() => {
      expect(result.current.activeSpace).toEqual(spaceB);
      expect(result.current.spaces).toEqual([spaceA, spaceB]);
    });

    expect(spacesManager.getSpaces).toHaveBeenCalledTimes(1);
  });

  it('leaves cached spaces unchanged when the emitted active space already exists', async () => {
    const activeSpace$ = new Subject<Space>();
    const spaceA = createSpace({ id: 'alpha', name: 'Alpha' });
    const spaceB = createSpace({ id: 'beta', name: 'Beta' });

    const spacesManager = spacesManagerMock.create();
    spacesManager.getSpaces.mockResolvedValue([spaceA, spaceB]);
    Object.defineProperty(spacesManager, 'onActiveSpaceChange$', {
      get: () => activeSpace$.asObservable(),
    });

    const { result } = renderHookWithQueryClient(() => useSpacesInfo(spacesManager));

    await waitFor(() => {
      expect(result.current.spaces).toEqual([spaceA, spaceB]);
    });

    const previousSpaces = result.current.spaces;

    act(() => {
      activeSpace$.next(spaceA);
    });

    expect(result.current.activeSpace).toEqual(spaceA);
    expect(result.current.spaces).toBe(previousSpaces);
    expect(spacesManager.getSpaces).toHaveBeenCalledTimes(1);
  });

  it('does not prematurely seed the cache while the initial getSpaces request is pending', async () => {
    const activeSpace$ = new Subject<Space>();
    const spaceA = createSpace({ id: 'alpha', name: 'Alpha' });
    const spaceB = createSpace({ id: 'beta', name: 'Beta' });

    let resolveGetSpaces!: (spaces: Space[]) => void;
    const getSpacesPromise = new Promise<Space[]>((resolve) => {
      resolveGetSpaces = resolve;
    });

    const spacesManager = spacesManagerMock.create();
    spacesManager.getSpaces.mockReturnValue(getSpacesPromise);
    Object.defineProperty(spacesManager, 'onActiveSpaceChange$', {
      get: () => activeSpace$.asObservable(),
    });

    const { result } = renderHookWithQueryClient(() => useSpacesInfo(spacesManager));

    act(() => {
      activeSpace$.next(spaceA);
    });

    expect(result.current.activeSpace).toEqual(spaceA);
    expect(result.current.spaces).toBeUndefined();
    expect(result.current.isLoading).toBe(true);
    expect(spacesManager.getSpaces).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveGetSpaces([spaceA, spaceB]);
      await getSpacesPromise;
    });

    await waitFor(() => {
      expect(result.current.spaces).toEqual([spaceA, spaceB]);
      expect(result.current.isLoading).toBe(false);
    });

    expect(spacesManager.getSpaces).toHaveBeenCalledTimes(1);
  });

  it('keeps isLoading false during background refetches once spaces are cached', async () => {
    const spaceA = createSpace({ id: 'alpha', name: 'Alpha' });
    const spaceB = createSpace({ id: 'beta', name: 'Beta' });

    let resolveRefetch!: (spaces: Space[]) => void;
    const refetchPromise = new Promise<Space[]>((resolve) => {
      resolveRefetch = resolve;
    });

    const spacesManager = spacesManagerMock.create();
    spacesManager.getSpaces.mockResolvedValueOnce([spaceA]).mockReturnValueOnce(refetchPromise);

    const { result } = renderHookWithQueryClient(() => useSpacesInfo(spacesManager));

    await waitFor(() => {
      expect(result.current.spaces).toEqual([spaceA]);
      expect(result.current.isLoading).toBe(false);
    });

    let refetchCall!: Promise<unknown>;
    act(() => {
      refetchCall = result.current.refetch();
    });

    expect(result.current.isLoading).toBe(false);

    await act(async () => {
      resolveRefetch([spaceA, spaceB]);
      await refetchCall;
    });

    await waitFor(() => {
      expect(result.current.spaces).toEqual([spaceA, spaceB]);
    });
  });
});

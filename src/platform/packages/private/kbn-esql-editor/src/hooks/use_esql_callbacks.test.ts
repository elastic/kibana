/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { renderHook } from '@testing-library/react';
import type { CoreStart } from '@kbn/core/public';
import type { MapCache } from 'lodash';
import type { FavoritesClient } from '@kbn/content-management-favorites-public';
import { CACHE_INVALIDATE_DELAY, type MemoizedCaches } from './use_memoized_caches';
import { useEsqlCallbacks } from './use_esql_callbacks';
import * as sharedSourcesCache from './shared_sources_cache';
import type { StarredQueryMetadata } from '../editor_footer/esql_starred_queries_service';

const createMapCache = (): MapCache => {
  const store = new Map<string, unknown>();
  return {
    get: jest.fn((key: string) => store.get(key)),
    set: jest.fn((key: string, value: unknown) => {
      store.set(key, value);
      return store as unknown as MapCache;
    }),
    has: jest.fn((key: string) => store.has(key)),
    delete: jest.fn((key: string) => store.delete(key)),
    clear: jest.fn(() => store.clear()),
  };
};

// A lodash-memoized function carries its own cache in `.cache`, replaced together with the function.
const createMemoizedFn = <TArgs extends unknown[]>(implementation?: (...args: TArgs) => unknown) =>
  Object.assign(jest.fn(implementation), { cache: createMapCache() });

// Never resolves, so getColumnsFor stays pending and we can assert on the AbortSignal passed in.
const createPendingFieldsFn = () =>
  createMemoizedFn(({ signal }: { signal?: AbortSignal }) => ({
    timestamp: Date.now(),
    result: new Promise(() => {
      // capture for assertions via the mock's call args
      void signal;
    }),
  })) as unknown as MemoizedCaches['fields'];

const createDefaultParams = () => {
  const caches = {
    fields: createPendingFieldsFn(),
    sourcesByName: createMemoizedFn(),
    historyStarredItems: createMemoizedFn(),
    timeseriesIndices: createMemoizedFn(() => ({
      timestamp: Date.now(),
      result: Promise.resolve({ indices: [] }),
    })),
  } as unknown as MemoizedCaches;

  const data = {
    query: {
      timefilter: {
        timefilter: {
          getTime: jest.fn().mockReturnValue({ from: 'now-15m', to: 'now' }),
        },
      },
    },
    search: {
      search: jest.fn(),
    },
  } as unknown as Parameters<typeof useEsqlCallbacks>[0]['data'];

  const core = {
    http: {},
    pricing: { getActiveProduct: jest.fn() },
  } as unknown as CoreStart;

  return {
    core,
    data,
    histogramBarTarget: 50,
    minimalQueryRef: { current: 'FROM logs' },
    caches,
    favoritesClient: {} as FavoritesClient<StarredQueryMetadata>,
    getJoinIndicesCallback: jest.fn(),
    enableResourceBrowser: false,
  } as unknown as Parameters<typeof useEsqlCallbacks>[0];
};

const logs = { name: 'logs', hidden: false };

describe('useEsqlCallbacks', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('getSources', () => {
    it('forwards forced refresh to the shared sources cache', async () => {
      const params = createDefaultParams();
      const fetchSpy = jest
        .spyOn(sharedSourcesCache, 'fetchSharedSources')
        .mockResolvedValue([logs]);
      const { result } = renderHook(() => useEsqlCallbacks(params));

      await result.current.getSources?.({ forceRefresh: true });

      expect(fetchSpy).toHaveBeenCalledWith(
        expect.objectContaining({ core: params.core, forceRefresh: true })
      );
    });

    it('fetches the shared sources with the project routing of the editor', async () => {
      const params = { ...createDefaultParams(), projectRouting: '_alias:_origin' };
      const fetchSpy = jest
        .spyOn(sharedSourcesCache, 'fetchSharedSources')
        .mockResolvedValue([logs]);

      const { result } = renderHook(() => useEsqlCallbacks(params));

      expect(await result.current.getSources!()).toEqual([logs]);
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.objectContaining({ core: params.core, projectRouting: '_alias:_origin' })
      );
    });

    it('releases the shared sources request when the editor unmounts', async () => {
      const params = createDefaultParams();
      const fetchSpy = jest
        .spyOn(sharedSourcesCache, 'fetchSharedSources')
        .mockReturnValue(new Promise(() => {}));
      const releaseSpy = jest.spyOn(sharedSourcesCache, 'releaseSharedSources');

      const { result, unmount } = renderHook(() => useEsqlCallbacks(params));

      void result.current.getSources!();
      const [{ consumer }] = fetchSpy.mock.calls[0];

      expect(releaseSpy).not.toHaveBeenCalled();

      unmount();

      // The same object, and not just an equal one: the cache identifies the editor by it.
      expect(releaseSpy.mock.calls).toHaveLength(1);
      expect(releaseSpy.mock.calls[0][0]).toBe(consumer);
    });

    it('keeps the shared sources request when the fields cache is replaced', async () => {
      const params = createDefaultParams();
      const releaseSpy = jest.spyOn(sharedSourcesCache, 'releaseSharedSources');

      const { rerender } = renderHook((props) => useEsqlCallbacks(props), {
        initialProps: params,
      });
      // A project routing change recreates the fields memoized function and its cache.
      rerender({ ...params, caches: { ...params.caches, fields: createPendingFieldsFn() } });

      expect(releaseSpy).not.toHaveBeenCalled();
    });
  });

  describe('getSourcesByName', () => {
    const mockSourcesByName = (params: ReturnType<typeof createDefaultParams>, result: unknown) =>
      (params.caches.sourcesByName as unknown as jest.Mock).mockReturnValue({
        timestamp: Date.now(),
        result,
      });

    it('asks for the named sources when the full list is not loaded', async () => {
      const params = createDefaultParams();
      jest.spyOn(sharedSourcesCache, 'getLoadedSharedSources').mockReturnValue(undefined);
      const fetchSpy = jest.spyOn(sharedSourcesCache, 'fetchSharedSources');
      mockSourcesByName(params, Promise.resolve([logs]));

      const { result } = renderHook(() => useEsqlCallbacks(params));

      expect(await result.current.getSourcesByName!(['logs', 'missing'])).toEqual([logs]);
      expect(params.caches.sourcesByName).toHaveBeenCalledWith(
        ['logs', 'missing'],
        params.core.http,
        undefined,
        expect.any(AbortSignal)
      );
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('reuses the full list once it is loaded', async () => {
      const params = { ...createDefaultParams(), projectRouting: '_alias:_origin' };
      const loaded = [logs, { name: 'metrics', hidden: false }];
      const loadedSpy = jest
        .spyOn(sharedSourcesCache, 'getLoadedSharedSources')
        .mockReturnValue(loaded);

      const { result } = renderHook(() => useEsqlCallbacks(params));

      expect(await result.current.getSourcesByName!(['logs'])).toBe(loaded);
      expect(loadedSpy).toHaveBeenCalledWith('_alias:_origin');
      expect(params.caches.sourcesByName).not.toHaveBeenCalled();
    });

    it('asks again for named sources that are older than the invalidate time', async () => {
      const params = createDefaultParams();
      jest.spyOn(sharedSourcesCache, 'getLoadedSharedSources').mockReturnValue(undefined);
      params.caches.sourcesByName.cache.set('logs', {
        timestamp: Date.now() - (CACHE_INVALIDATE_DELAY + 1),
        result: Promise.resolve([]),
      });
      mockSourcesByName(params, Promise.resolve([logs]));

      const { result } = renderHook(() => useEsqlCallbacks(params));
      await result.current.getSourcesByName!(['logs']);

      expect(params.caches.sourcesByName.cache.delete).toHaveBeenCalledWith('logs');
    });

    it('returns no sources when the request fails', async () => {
      const params = createDefaultParams();
      jest.spyOn(sharedSourcesCache, 'getLoadedSharedSources').mockReturnValue(undefined);
      mockSourcesByName(params, Promise.reject(new Error('failed')));

      const { result } = renderHook(() => useEsqlCallbacks(params));

      expect(await result.current.getSourcesByName!(['logs'])).toEqual([]);
    });
  });

  describe('getColumnsFor', () => {
    it('aborts the in-flight request when the editor unmounts', async () => {
      const params = createDefaultParams();
      const { result, unmount } = renderHook(() => useEsqlCallbacks(params));

      // Kick off a request — it stays pending because the mock never resolves.
      void result.current.getColumnsFor!({ query: 'FROM logs | LIMIT 10' });

      const memoized = params.caches.fields as unknown as jest.Mock;
      expect(memoized).toHaveBeenCalledTimes(1);
      const signal = memoized.mock.calls[0][0].signal as AbortSignal;
      expect(signal.aborted).toBe(false);

      unmount();

      expect(signal.aborted).toBe(true);
      // Cache entry for the in-flight query is purged so a remount doesn't
      // reuse the now-aborted promise.
      expect(params.caches.fields.cache.delete).toHaveBeenCalledWith('FROM logs | LIMIT 10');
    });

    it('aborts the previous request when a different query is requested', async () => {
      const params = createDefaultParams();
      const { result } = renderHook(() => useEsqlCallbacks(params));

      void result.current.getColumnsFor!({ query: 'FROM logs | LIMIT 10' });
      const memoized = params.caches.fields as unknown as jest.Mock;
      const firstSignal = memoized.mock.calls[0][0].signal as AbortSignal;

      void result.current.getColumnsFor!({ query: 'FROM metrics | LIMIT 10' });
      const secondSignal = memoized.mock.calls[1][0].signal as AbortSignal;

      expect(firstSignal.aborted).toBe(true);
      expect(secondSignal.aborted).toBe(false);
      expect(params.caches.fields.cache.delete).toHaveBeenCalledWith('FROM logs | LIMIT 10');
    });

    it('restarts the columns request when the fields cache is replaced', async () => {
      const params = createDefaultParams();
      const { result, rerender } = renderHook((props) => useEsqlCallbacks(props), {
        initialProps: params,
      });

      void result.current.getColumnsFor!({ query: 'FROM logs | LIMIT 10' });
      const memoized = params.caches.fields as unknown as jest.Mock;
      const firstSignal = memoized.mock.calls[0][0].signal as AbortSignal;

      // A project routing change recreates the fields memoized function and its cache.
      const replacement = createPendingFieldsFn();
      rerender({ ...params, caches: { ...params.caches, fields: replacement } });
      void result.current.getColumnsFor!({ query: 'FROM logs | LIMIT 10' });
      const secondSignal = (replacement as unknown as jest.Mock).mock.calls[0][0]
        .signal as AbortSignal;

      expect(firstSignal.aborted).toBe(true);
      expect(secondSignal.aborted).toBe(false);
    });

    it('does not abort when the same query is requested again', async () => {
      const params = createDefaultParams();
      const { result } = renderHook(() => useEsqlCallbacks(params));

      void result.current.getColumnsFor!({ query: 'FROM logs | LIMIT 10' });
      const memoized = params.caches.fields as unknown as jest.Mock;
      const firstSignal = memoized.mock.calls[0][0].signal as AbortSignal;

      void result.current.getColumnsFor!({ query: 'FROM logs | LIMIT 10' });

      expect(firstSignal.aborted).toBe(false);
      expect(params.caches.fields.cache.delete).not.toHaveBeenCalled();
    });

    it('does not wipe a fresh cache entry when a stale aborted request finally resolves', async () => {
      const params = createDefaultParams();

      // Wire memoizedFieldsFromESQL to behave like lodash memoize on top of the
      // shared cache, so we can observe cache state across calls.
      const deferreds: Array<{ resolve: (value: unknown) => void }> = [];
      (params.caches.fields as unknown as jest.Mock).mockImplementation(
        ({ esqlQuery }: { esqlQuery: string }) => {
          if (params.caches.fields.cache.has(esqlQuery)) {
            return params.caches.fields.cache.get(esqlQuery);
          }
          let resolve!: (value: unknown) => void;
          const promise = new Promise((res) => {
            resolve = res;
          });
          const entry = { timestamp: Date.now(), result: promise };
          params.caches.fields.cache.set(esqlQuery, entry);
          deferreds.push({ resolve });
          return entry;
        }
      );

      const { result } = renderHook(() => useEsqlCallbacks(params));

      // A: first request for Q1 — populates cache, awaits.
      void result.current.getColumnsFor!({ query: 'Q1' });
      expect(params.caches.fields.cache.has('Q1')).toBe(true);

      // B: supersede with Q2 — abort-time cleanup deletes Q1 entry.
      void result.current.getColumnsFor!({ query: 'Q2' });
      expect(params.caches.fields.cache.has('Q1')).toBe(false);
      expect(params.caches.fields.cache.has('Q2')).toBe(true);

      // C: re-request Q1 — fresh in-flight entry.
      void result.current.getColumnsFor!({ query: 'Q1' });
      expect(params.caches.fields.cache.has('Q1')).toBe(true);
      const freshEntry = params.caches.fields.cache.get('Q1');

      // A's original promise finally resolves; its continuation must not wipe
      // the entry that now belongs to C.
      deferreds[0].resolve([]);
      await Promise.resolve();
      await Promise.resolve();

      expect(params.caches.fields.cache.has('Q1')).toBe(true);
      expect(params.caches.fields.cache.get('Q1')).toBe(freshEntry);
    });
  });
});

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
import {
  CACHE_INVALIDATE_DELAY,
  DATA_SOURCES_CACHE_KEY,
  type MemoizedCaches,
} from './use_memoized_caches';
import { useEsqlCallbacks } from './use_esql_callbacks';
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
    sources: createMemoizedFn(),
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

describe('useEsqlCallbacks', () => {
  describe('getSources', () => {
    it('bypasses the editor cache and forwards forced refresh to the request', async () => {
      const params = createDefaultParams();
      jest.mocked(params.caches.sources).mockReturnValue({
        timestamp: Date.now(),
        result: Promise.resolve([]),
      });
      const { result } = renderHook(() => useEsqlCallbacks(params));
      await result.current.getSources?.({ forceRefresh: true });
      expect(params.caches.sources.cache.delete).toHaveBeenCalledWith(DATA_SOURCES_CACHE_KEY);
      expect(params.caches.sources).toHaveBeenCalledWith(
        params.core,
        undefined,
        undefined,
        expect.any(AbortSignal),
        true
      );
    });

    it('cleans correctly the dataSourcesCache when getSources is called after invalidate time', async () => {
      const params = createDefaultParams();
      const staleTimestamp = Date.now() - (CACHE_INVALIDATE_DELAY + 1);
      params.caches.sources.cache.set(DATA_SOURCES_CACHE_KEY, {
        timestamp: staleTimestamp,
        result: Promise.resolve([]),
      });

      (params.caches.sources as unknown as jest.Mock).mockReturnValue({
        timestamp: Date.now(),
        result: Promise.resolve([]),
      });

      const { result } = renderHook(() => useEsqlCallbacks(params));

      await result.current.getSources!();

      expect(params.caches.sources.cache.delete).toHaveBeenCalledWith(DATA_SOURCES_CACHE_KEY);
      expect(params.caches.sources.cache.has(DATA_SOURCES_CACHE_KEY)).toBe(false);
    });

    it('do not clean the dataSourcesCache when getSources is called before invalidate time', async () => {
      const params = createDefaultParams();
      const cacheEntry = {
        timestamp: Date.now(),
        result: Promise.resolve([]),
      };
      params.caches.sources.cache.set(DATA_SOURCES_CACHE_KEY, cacheEntry);

      (params.caches.sources as unknown as jest.Mock).mockReturnValue({
        timestamp: Date.now(),
        result: Promise.resolve([]),
      });

      const { result } = renderHook(() => useEsqlCallbacks(params));

      await result.current.getSources!();

      expect(params.caches.sources.cache.delete).not.toHaveBeenCalled();
      expect(params.caches.sources.cache.has(DATA_SOURCES_CACHE_KEY)).toBe(true);
      expect(params.caches.sources.cache.get(DATA_SOURCES_CACHE_KEY)).toBe(cacheEntry);
    });

    it('aborts the in-flight sources request when the editor unmounts', async () => {
      const params = createDefaultParams();

      let capturedSignal: AbortSignal | undefined;
      (params.caches.sources as unknown as jest.Mock).mockImplementation(
        (_core: unknown, _getLicense: unknown, _enrichSources: unknown, signal?: AbortSignal) => {
          capturedSignal = signal;
          return { timestamp: Date.now(), result: new Promise(() => {}) };
        }
      );

      const { result, unmount } = renderHook(() => useEsqlCallbacks(params));

      void result.current.getSources!();

      expect(capturedSignal).toBeDefined();
      expect(capturedSignal!.aborted).toBe(false);

      unmount();

      expect(capturedSignal!.aborted).toBe(true);
    });

    it('keeps sources requests alive when the fields cache is replaced', async () => {
      const params = createDefaultParams();

      let capturedSignal: AbortSignal | undefined;
      (params.caches.sources as unknown as jest.Mock).mockImplementation(
        (_core: unknown, _getLicense: unknown, _enrichSources: unknown, signal?: AbortSignal) => {
          capturedSignal = signal;
          return { timestamp: Date.now(), result: new Promise(() => {}) };
        }
      );

      const { result, rerender } = renderHook((props) => useEsqlCallbacks(props), {
        initialProps: params,
      });
      // A project routing change recreates the fields memoized function and its cache.
      rerender({ ...params, caches: { ...params.caches, fields: createPendingFieldsFn() } });

      void result.current.getSources!();

      expect(capturedSignal!.aborted).toBe(false);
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

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useCallback, useMemo, useRef } from 'react';
import { memoize, type MapCache } from 'lodash';
import type { CoreStart, HttpStart } from '@kbn/core/public';
import type { ILicense } from '@kbn/licensing-types';
import type { ESQLCallbacks, ESQLControlVariable, ESQLSourceResult } from '@kbn/esql-types';
import type { TimeRange } from '@kbn/es-query';
import type { FavoritesClient } from '@kbn/content-management-favorites-public';
import {
  getIndexPatternFromESQLQuery,
  getESQLSources,
  getEsqlSourceColumns,
  getJoinIndices,
  getTimeseriesIndices,
  getProjectRoutingFromEsqlQuery,
  getRemoteClustersFromESQLQuery,
} from '@kbn/esql-utils';
import type { getHistoryItems } from '../history_local_storage';
import type { StarredQueryMetadata } from '../editor_footer/esql_starred_queries_service';

// refresh the esql cache entry after 10 minutes
export const CACHE_INVALIDATE_DELAY = 10 * 60 * 1000;
export const DATA_SOURCES_CACHE_KEY = 'dataSources';
export const HISTORY_STARRED_ITEMS_CACHE_KEY = 'historyStarredItems';
export const JOIN_INDICES_CACHE_KEY = 'joinIndices';
export const TIMESERIES_INDICES_CACHE_KEY = 'timeseriesIndices';

export const clearCacheWhenOld = (cache: MapCache, key: string) => {
  if (cache.has(key)) {
    const cacheEntry = cache.get(key);
    if (Date.now() - cacheEntry.timestamp > CACHE_INVALIDATE_DELAY) {
      cache.delete(key);
    }
  }
};

interface UseMemoizedCachesParams {
  code: string;
  core: CoreStart;
  favoritesClient: FavoritesClient<StarredQueryMetadata>;
  pickerProjectRouting: string | undefined;
}

export const useMemoizedCaches = ({
  code,
  core,
  favoritesClient,
  pickerProjectRouting,
}: UseMemoizedCachesParams) => {
  // `SET project_routing` in the query takes precedence over the project picker selection.
  const setProjectRouting = useMemo(() => getProjectRoutingFromEsqlQuery(code), [code]);
  const effectiveProjectRouting = setProjectRouting ?? pickerProjectRouting;

  // Recreated when effectiveProjectRouting changes, like the caches below.
  const fields = useMemo(() => {
    const fn = memoize(
      ({
        esqlQuery,
        timeRange,
        variables,
        signal,
      }: {
        esqlQuery: string;
        timeRange: TimeRange;
        variables?: ESQLControlVariable[];
        signal?: AbortSignal;
      }) => ({
        timestamp: Date.now(),
        result: getEsqlSourceColumns({
          esqlQuery,
          http: core.http,
          projectRouting: effectiveProjectRouting,
          timeRange,
          variables,
          signal,
        }),
      }),
      ({ esqlQuery }) => esqlQuery
    );

    return fn;
  }, [core.http, effectiveProjectRouting]);

  const sources = useMemo(() => {
    // effectiveProjectRouting as a useMemo dependency ensures a fresh cache (and therefore a fresh fetch)
    // whenever either the SET statement or the picker selection changes.
    const fn = memoize(
      (
        services: CoreStart,
        getLicense: (() => Promise<ILicense | undefined>) | undefined,
        enrichSources: ((sources: ESQLSourceResult[]) => Promise<ESQLSourceResult[]>) | undefined,
        signal: AbortSignal | undefined,
        forceRefresh = false
      ) => ({
        timestamp: Date.now(),
        result: getESQLSources(
          services,
          getLicense,
          enrichSources,
          signal,
          effectiveProjectRouting,
          forceRefresh
        ),
      }),
      () => DATA_SOURCES_CACHE_KEY
    );

    return fn;
  }, [effectiveProjectRouting]);

  // React-level cache for join indices — recreated when effectiveProjectRouting changes,
  // which discards the old cache entries and forces a fresh fetch with the new routing.
  const joinIndices = useMemo(() => {
    const fn = memoize(
      (query: string, http: HttpStart) => {
        const result = getJoinIndices(query, http, effectiveProjectRouting);
        const key = getRemoteClustersFromESQLQuery(query)?.join(',') ?? JOIN_INDICES_CACHE_KEY;
        result.catch(() => {
          if (fn.cache.get(key)?.result === result) fn.cache.delete(key);
        });
        return { timestamp: Date.now(), result };
      },
      (query: string) => getRemoteClustersFromESQLQuery(query)?.join(',') ?? JOIN_INDICES_CACHE_KEY
    );
    return fn;
  }, [effectiveProjectRouting]);

  // React-level cache for timeseries indices — recreated when effectiveProjectRouting changes.
  // On rejection the cache entry is removed so the next call retries.
  const timeseriesIndices = useMemo(() => {
    const fn = memoize(
      (http: HttpStart, signal?: AbortSignal) => {
        const result = getTimeseriesIndices(http, effectiveProjectRouting, signal);
        result.catch(() => {
          if (fn.cache.get(TIMESERIES_INDICES_CACHE_KEY)?.result === result)
            fn.cache.delete(TIMESERIES_INDICES_CACHE_KEY);
        });
        return { timestamp: Date.now(), result };
      },
      () => TIMESERIES_INDICES_CACHE_KEY
    );
    return fn;
  }, [effectiveProjectRouting]);

  const historyStarredItems = useMemo(() => {
    const fn = memoize(
      (...args: [typeof getHistoryItems, typeof favoritesClient]) => ({
        timestamp: Date.now(),
        result: (async () => {
          const [getHistoryItemsFn, favoritesClientInstance] = args;
          const historyItems = getHistoryItemsFn('desc');
          // exclude error queries from history items as
          // we don't want to suggest them
          const queryStrings = historyItems
            .filter((item) => item.status !== 'error')
            .map((item) => item.queryString);

          try {
            const { favoriteMetadata } = (await favoritesClientInstance?.getFavorites()) || {};

            if (favoriteMetadata) {
              Object.keys(favoriteMetadata).forEach((id) => {
                const item = favoriteMetadata[id];
                const { queryString } = item;
                queryStrings.push(queryString);
              });
            }
          } catch {
            // do nothing
          }

          return queryStrings;
        })(),
      }),
      // Constant key: single cache entry, invalidated via cache.clear() in clearCacheWhenOld()
      () => HISTORY_STARRED_ITEMS_CACHE_KEY
    );

    return fn;
  }, []);

  // Extract source command and build minimal query with cluster prefixes
  const minimalQuery = useMemo(() => {
    const prefix = code.match(/\b(FROM|TS)\b/i)?.[1]?.toUpperCase();
    const indexPattern = getIndexPatternFromESQLQuery(code);

    return prefix && indexPattern ? `${prefix} ${indexPattern}` : '';
  }, [code]);

  const minimalQueryRef = useRef(minimalQuery);
  minimalQueryRef.current = minimalQuery;

  const getJoinIndicesCallback = useCallback<Required<ESQLCallbacks>['getJoinIndices']>(
    async (cacheOptions) => {
      const cacheKey =
        getRemoteClustersFromESQLQuery(minimalQueryRef.current)?.join(',') ??
        JOIN_INDICES_CACHE_KEY;
      if (cacheOptions?.forceRefresh) {
        joinIndices.cache.delete(cacheKey);
      } else {
        clearCacheWhenOld(joinIndices.cache, cacheKey);
      }
      const result = await joinIndices(minimalQueryRef.current, core.http).result;
      return result;
    },
    [core.http, joinIndices]
  );

  return {
    // Each memoized function carries its own cache in `.cache`
    caches: { fields, sources, timeseriesIndices, historyStarredItems },
    minimalQueryRef,
    effectiveProjectRouting,
    getJoinIndicesCallback,
  };
};

export type MemoizedCaches = ReturnType<typeof useMemoizedCaches>['caches'];

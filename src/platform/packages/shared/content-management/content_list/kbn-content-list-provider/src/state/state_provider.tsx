/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useMemo, useReducer, useCallback, useState } from 'react';
import type { ReactNode } from 'react';
import type { ContentListClientState, ContentListStateContextValue } from './types';
import { ContentListStateContext } from './use_content_list_state';
import { useContentListConfig } from '../context';
import { isPaginationConfig, isSearchConfig } from '../features';
import { DEFAULT_PAGE_SIZE } from '../features/pagination';
import { getPersistedSort } from '../features/sorting';
import { getPersistedPageSize } from '../features/pagination';
import type { PaginationConfig } from '../features/pagination';
import { reducer, DEFAULT_SELECTION } from './state_reducer';
import { useContentListItemsQuery } from '../query';
import { ContentListUrlSync } from '../features/url_sync';

/**
 * Props for `ContentListStateProvider`.
 */
export interface ContentListStateProviderProps {
  /** Child components that will have access to the state context. */
  children: ReactNode;
}

/**
 * Resolve the initial page size from pagination config.
 *
 * Precedence:
 * 1. Persisted page size for the given `queryKeyScope` (user preference).
 * 2. Explicit `pagination.initialPageSize` (if provided).
 * 3. {@link DEFAULT_PAGE_SIZE}.
 */
const resolveInitialPageSize = (
  queryKeyScope: string,
  pagination?: PaginationConfig | boolean
): number => {
  const configuredDefault =
    isPaginationConfig(pagination) && typeof pagination.initialPageSize === 'number'
      ? pagination.initialPageSize
      : DEFAULT_PAGE_SIZE;

  return getPersistedPageSize(queryKeyScope, configuredDefault);
};

/**
 * Internal provider component that manages the runtime state of the content list.
 *
 * This provider:
 * - Manages client-controlled state (search, filters, sort, pagination, selection) via reducer.
 * - Uses React Query for data fetching with caching and deduplication.
 * - Combines client state with query data for a unified state interface.
 *
 * Initial state is resolved at mount. See {@link ContentListProvider} for remounting guidance.
 *
 * @internal This is automatically included when using `ContentListProvider`.
 */
export const ContentListStateProvider = ({ children }: ContentListStateProviderProps) => {
  const { features, queryKeyScope, allowedSorts } = useContentListConfig();
  const { pagination, search } = features;
  const { defaultSort, isAllowed } = allowedSorts;

  const [initialSort] = useState(() => getPersistedSort(queryKeyScope, isAllowed) ?? defaultSort);

  // Determine initial page size from pagination config or persisted value.
  const initialPageSize = useMemo(
    () => resolveInitialPageSize(queryKeyScope, pagination),
    [pagination, queryKeyScope]
  );

  // Determine initial search from search config (default: undefined).
  const initialSearch = useMemo(() => {
    if (isSearchConfig(search) && search.initialSearch) {
      return search.initialSearch;
    }
    return undefined;
  }, [search]);

  // Initial client state (query text, sort, page, selection).
  const initialClientState: ContentListClientState = useMemo(
    () => ({
      queryText: initialSearch ?? '',
      sort: initialSort,
      page: { index: 0, size: initialPageSize },
      selection: { ...DEFAULT_SELECTION },
    }),
    [initialSort, initialPageSize, initialSearch]
  );

  const [clientState, dispatch] = useReducer(reducer, initialClientState);

  // Use React Query for data fetching - returns query data directly.
  const {
    items,
    totalItems,
    isLoading,
    isFetching,
    error,
    hasNoItems,
    hasNoResults,
    hasActiveQuery,
    refetch: queryRefetch,
    requery: queryRequery,
  } = useContentListItemsQuery(clientState);

  const { dataSource } = useContentListConfig();

  const refetch = useCallback(() => queryRefetch(), [queryRefetch]);

  const refresh = useCallback(async () => {
    await dataSource.onRefresh?.();
    await queryRequery();
  }, [dataSource, queryRequery]);

  const contextValue: ContentListStateContextValue = useMemo(
    () => ({
      state: {
        ...clientState,
        items,
        totalItems,
        isLoading,
        isFetching,
        error,
        hasNoItems,
        hasNoResults,
        hasActiveQuery,
      },
      dispatch,
      refetch,
      refresh,
    }),
    [
      clientState,
      items,
      totalItems,
      isLoading,
      isFetching,
      error,
      hasNoItems,
      hasNoResults,
      hasActiveQuery,
      dispatch,
      refetch,
      refresh,
    ]
  );

  return (
    <ContentListStateContext.Provider value={contextValue}>
      <ContentListUrlSync initialSort={initialSort} />
      {children}
    </ContentListStateContext.Provider>
  );
};

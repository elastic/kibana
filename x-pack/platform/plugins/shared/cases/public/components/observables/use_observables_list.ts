/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { MAX_OBSERVABLE_VALUE_LENGTH } from '../../../common/constants';
import type { FindObservablesRequest, ObservableSortField } from '../../../common/types/api';
import type { Observable } from '../../../common/types/domain';
import { useFindCaseObservables } from '../../containers/use_find_case_observables';

/** Up to 50, so a selected page fits the 50 ids that bulk delete and workflows accept. */
export const OBSERVABLES_PAGE_SIZES = [10, 25, 50] as const;
export const DEFAULT_OBSERVABLES_PAGE_SIZE = 50;

export interface ObservablesSort {
  field: ObservableSortField;
  direction: 'asc' | 'desc';
}

const DEFAULT_SORT: ObservablesSort = { field: 'createdAt', direction: 'desc' };

export interface ObservablesList {
  observables: Observable[];
  /** How many observables match the search and type filter, across every page. */
  total: number;
  /** A search or a type filter is set, so `total` counts the matches rather than every observable. */
  isFiltered: boolean;
  /**
   * A search is set and matched no observable. Not while a type filter is set, so the table that
   * holds the filter stays on screen and it can be cleared, and not when the request failed.
   */
  searchMatchesNone: boolean;
  pageIndex: number;
  pageSize: number;
  sort: ObservablesSort;
  selectedTypeKeys: string[];
  hasPreviousPage: boolean;
  hasNextPage: boolean;
  /** Loading with nothing to show yet. */
  isLoading: boolean;
  /** Loading, including while the previous page stays on screen. */
  isFetching: boolean;
  /** The observables on screen belong to the page before, while the requested one loads. */
  isPreviousData: boolean;
  isError: boolean;
  goToPreviousPage: () => void;
  goToNextPage: () => void;
  setPageSize: (pageSize: number) => void;
  setSort: (sort: ObservablesSort) => void;
  setSelectedTypeKeys: (typeKeys: string[]) => void;
}

interface Pages {
  /** The query the cursors belong to; a cursor only pages the query that returned it. */
  queryKey: string;
  /** The cursor of each page so far; the first page needs none. */
  cursors: Array<string | undefined>;
}

const FIRST_PAGE: Array<string | undefined> = [undefined];

/** Whether a search or type filter is set, and whether a search alone matched nothing. */
const getFilterState = ({
  search,
  selectedTypeKeys,
  isInitialLoading,
  isError,
  total,
}: {
  search: string;
  selectedTypeKeys: string[];
  isInitialLoading: boolean;
  isError: boolean;
  total: number;
}): Pick<ObservablesList, 'isFiltered' | 'searchMatchesNone'> => ({
  isFiltered: search.length > 0 || selectedTypeKeys.length > 0,
  searchMatchesNone:
    search.length > 0 &&
    selectedTypeKeys.length === 0 &&
    !isInitialLoading &&
    !isError &&
    total === 0,
});

/**
 * The state of the case view's observables list: one page at a time from the server, moved with a
 * cursor, so only previous and next pages are reachable. Changing the search, sort, page size or
 * type filter goes back to the first page.
 */
export const useObservablesList = ({
  caseId,
  inCommonWithCaseId,
  searchTerm,
  enabled,
  defaultPageSize = DEFAULT_OBSERVABLES_PAGE_SIZE,
}: {
  caseId: string;
  /** Lists only the observables whose type key and value this other case also holds. */
  inCommonWithCaseId?: string;
  searchTerm?: string;
  enabled: boolean;
  defaultPageSize?: number;
}): ObservablesList => {
  const [pageSize, setPageSize] = useState<number>(defaultPageSize);
  const [sort, setSort] = useState<ObservablesSort>(DEFAULT_SORT);
  const [selectedTypeKeys, setSelectedTypeKeys] = useState<string[]>([]);

  const search = searchTerm ?? '';
  // No stored observable that long can match, and the route rejects longer searches.
  const isSearchTooLong = search.length > MAX_OBSERVABLE_VALUE_LENGTH;

  const query = useMemo<FindObservablesRequest>(
    () => ({
      perPage: pageSize,
      ...(inCommonWithCaseId != null && { inCommonWithCaseId }),
      sortField: sort.field,
      sortOrder: sort.direction,
      ...(selectedTypeKeys.length > 0 && { typeKeys: selectedTypeKeys }),
      ...(search.length > 0 && { search }),
    }),
    [inCommonWithCaseId, pageSize, search, selectedTypeKeys, sort]
  );
  const queryKey = useMemo(() => JSON.stringify({ caseId, query }), [caseId, query]);

  const [pages, setPages] = useState<Pages>({ queryKey, cursors: FIRST_PAGE });
  const isNewQuery = pages.queryKey !== queryKey;
  // Back to the first page in the same render as the change, so no request goes out with a cursor
  // of another query, and forget the old cursors, so going back to that query starts over too.
  if (isNewQuery) {
    setPages({ queryKey, cursors: FIRST_PAGE });
  }
  const cursors = isNewQuery ? FIRST_PAGE : pages.cursors;
  const pageIndex = cursors.length - 1;
  const cursor = cursors[pageIndex];

  const { data, isInitialLoading, isFetching, isError, isPreviousData } = useFindCaseObservables({
    caseId,
    params: { ...query, ...(cursor != null && { cursor }) },
    enabled: enabled && !isSearchTooLong,
  });

  const nextCursor = data?.cursor ?? null;

  const goToPreviousPage = useCallback(
    () => setPages({ queryKey, cursors: cursors.length > 1 ? cursors.slice(0, -1) : cursors }),
    [cursors, queryKey]
  );

  const goToNextPage = useCallback(() => {
    if (nextCursor != null) {
      setPages({ queryKey, cursors: [...cursors, nextCursor] });
    }
  }, [cursors, nextCursor, queryKey]);

  const isEmptyLaterPage = pageIndex > 0 && !isPreviousData && data?.observables.length === 0;
  useEffect(() => {
    // A cached empty page may be stale. Only step back once the request succeeds.
    if (isEmptyLaterPage && !isFetching && !isError) {
      goToPreviousPage();
    }
  }, [goToPreviousPage, isEmptyLaterPage, isFetching, isError]);

  const hasResults = !isSearchTooLong && data != null;
  const total = hasResults ? data.total : 0;

  return {
    observables: hasResults ? data.observables : [],
    total,
    ...getFilterState({ search, selectedTypeKeys, isInitialLoading, isError, total }),
    pageIndex,
    pageSize,
    sort,
    selectedTypeKeys,
    hasPreviousPage: pageIndex > 0,
    hasNextPage: !isPreviousData && nextCursor != null,
    isLoading: isInitialLoading,
    isFetching,
    isPreviousData,
    isError,
    goToPreviousPage,
    goToNextPage,
    setPageSize,
    setSort,
    setSelectedTypeKeys,
  };
};

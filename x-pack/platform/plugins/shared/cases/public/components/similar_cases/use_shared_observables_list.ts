/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo, useState } from 'react';
import type { SimilarCaseUI } from '../../../common/ui/types';
import type { ObservablesList } from '../observables/use_observables_list';
import { OBSERVABLES_PAGE_SIZES } from '../observables/use_observables_list';

type Similarities = SimilarCaseUI['similarities'];

export type SharedObservable = Similarities['observables'][number];

export const DEFAULT_SHARED_OBSERVABLES_PAGE_SIZE: number = OBSERVABLES_PAGE_SIZES[1];

/**
 * One page of the observables two cases share, in the shape of the case view's observables list,
 * so the flyout searches, filters and pages them the same way.
 */
export interface SharedObservablesList extends Pick<
  ObservablesList,
  | 'total'
  | 'pageIndex'
  | 'pageSize'
  | 'selectedTypeKeys'
  | 'hasPreviousPage'
  | 'hasNextPage'
  | 'isLoading'
  | 'isFetching'
  | 'isPreviousData'
  | 'isError'
  | 'goToPreviousPage'
  | 'goToNextPage'
  | 'setPageSize'
  | 'setSelectedTypeKeys'
> {
  observables: SharedObservable[];
  /** How many observables the two cases share, in both stores. */
  totalShared: number;
  /** How many of them the list can reach, before any search or type filter. */
  reachable: number;
  /** The list reaches only some of the shared observables. */
  isPartial: boolean;
}

/** How many observables a similar case shares; an older server returns no total, so it counts the listed ones. */
export const getTotalShared = ({ observables, totalObservables }: Similarities): number =>
  Math.max(totalObservables ?? observables.length, observables.length);

/** Whether the value starts with the search, ignoring case, as the observables list route matches. */
const startsWithIgnoringCase = (value: string, search: string): boolean =>
  value.toLowerCase().startsWith(search.toLowerCase());

interface PageState {
  /** The query the page index belongs to; any other query starts on the first page. */
  queryKey: string;
  pageIndex: number;
}

/**
 * The observables a similar case shares with the source case, a page at a time. Today it reads the
 * shared observables the similar cases response holds, at most 50, and searches, filters and pages
 * them in memory. A route that pages every shared observable can replace this body and keep what it
 * returns, so the flyout does not change.
 */
export const useSharedObservablesList = ({
  sourceCaseId,
  similarCase,
  searchTerm,
}: {
  sourceCaseId: string;
  similarCase: SimilarCaseUI;
  searchTerm: string;
}): SharedObservablesList => {
  const [pageSize, setPageSize] = useState<number>(DEFAULT_SHARED_OBSERVABLES_PAGE_SIZE);
  const [selectedTypeKeys, setSelectedTypeKeys] = useState<string[]>([]);

  const { similarities } = similarCase;
  const listed = similarities.observables;
  const queryKey = JSON.stringify({
    sourceCaseId,
    similarCaseId: similarCase.id,
    searchTerm,
    selectedTypeKeys,
    pageSize,
  });

  const [page, setPage] = useState<PageState>({ queryKey, pageIndex: 0 });
  const isNewQuery = page.queryKey !== queryKey;
  // A new search, filter, page size or case starts on the first page, in the same render, and
  // forgets the page it was on, as the observables list does.
  if (isNewQuery) {
    setPage({ queryKey, pageIndex: 0 });
  }

  const matching = useMemo(() => {
    const typeKeys = new Set(selectedTypeKeys);

    return listed.filter(
      ({ typeKey, value }) =>
        (typeKeys.size === 0 || typeKeys.has(typeKey)) &&
        (searchTerm.length === 0 || startsWithIgnoringCase(value, searchTerm))
    );
  }, [listed, searchTerm, selectedTypeKeys]);

  const total = matching.length;
  // The case refetches while the flyout is open, so its list can shrink under the page shown.
  const lastPageIndex = Math.max(Math.ceil(total / pageSize) - 1, 0);
  const pageIndex = isNewQuery ? 0 : Math.min(page.pageIndex, lastPageIndex);
  const start = pageIndex * pageSize;
  const hasNextPage = start + pageSize < total;
  const totalShared = getTotalShared(similarities);

  const goToPreviousPage = useCallback(
    () => setPage({ queryKey, pageIndex: Math.max(pageIndex - 1, 0) }),
    [pageIndex, queryKey]
  );
  const goToNextPage = useCallback(() => {
    if (hasNextPage) {
      setPage({ queryKey, pageIndex: pageIndex + 1 });
    }
  }, [hasNextPage, pageIndex, queryKey]);

  return {
    observables: matching.slice(start, start + pageSize),
    total,
    totalShared,
    reachable: listed.length,
    isPartial: totalShared > listed.length,
    pageIndex,
    pageSize,
    selectedTypeKeys,
    hasPreviousPage: pageIndex > 0,
    hasNextPage,
    isLoading: false,
    isFetching: false,
    isPreviousData: false,
    isError: false,
    goToPreviousPage,
    goToNextPage,
    setPageSize,
    setSelectedTypeKeys,
  };
};

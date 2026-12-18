/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { OBSERVABLE_TYPES_BUILTIN } from '../../../common/constants';
import type { SimilarCaseUI } from '../../../common/ui/types';
import { useGetCaseConfiguration } from '../../containers/configure/use_get_case_configuration';
import type { ObservablesList } from '../observables/use_observables_list';
import { OBSERVABLES_PAGE_SIZES, useObservablesList } from '../observables/use_observables_list';
import { DELETED_OBSERVABLE_TYPE } from '../observables/translations';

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
}

/** How many observables a similar case shares; an older server returns no total, so it counts the listed ones. */
export const getTotalShared = ({ observables, totalObservables }: Similarities): number =>
  Math.max(totalObservables ?? observables.length, observables.length);

/**
 * The observables a similar case shares with the source case, a page at a time from the server,
 * newest first. The server lists every one of them, so the search and type filter reach them all.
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
  const list = useObservablesList({
    caseId: similarCase.id,
    inCommonWithCaseId: sourceCaseId,
    searchTerm,
    enabled: true,
    defaultPageSize: DEFAULT_SHARED_OBSERVABLES_PAGE_SIZE,
  });
  const { data: configuration, isLoading: isLoadingConfiguration } = useGetCaseConfiguration();

  const typeLabels = useMemo(
    () =>
      new Map(
        [...OBSERVABLE_TYPES_BUILTIN, ...configuration.observableTypes].map(({ key, label }) => [
          key,
          label,
        ])
      ),
    [configuration.observableTypes]
  );

  const observables = useMemo(
    () =>
      list.observables.map(({ typeKey, value }) => ({
        typeKey,
        value,
        // The server leaves out types no longer configured; one deleted since still has a label.
        typeLabel: typeLabels.get(typeKey) ?? DELETED_OBSERVABLE_TYPE,
      })),
    [list.observables, typeLabels]
  );

  return {
    observables,
    total: list.total,
    totalShared: getTotalShared(similarCase.similarities),
    pageIndex: list.pageIndex,
    pageSize: list.pageSize,
    selectedTypeKeys: list.selectedTypeKeys,
    hasPreviousPage: list.hasPreviousPage,
    hasNextPage: list.hasNextPage,
    // Until the configuration loads, custom types have no label.
    isLoading: list.isLoading || isLoadingConfiguration,
    isFetching: list.isFetching,
    isPreviousData: list.isPreviousData,
    isError: list.isError,
    goToPreviousPage: list.goToPreviousPage,
    goToNextPage: list.goToNextPage,
    setPageSize: list.setPageSize,
    setSelectedTypeKeys: list.setSelectedTypeKeys,
  };
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useMemo } from 'react';
import { FetchStatus } from '../../../types';
import { useDataState } from '../../hooks/use_data_state';
import { useCurrentTabDataStateContainer } from '../../state_management/redux';

/**
 * Return type for the hook
 */
export interface UseFetchMoreRecordsResult {
  isMoreDataLoading: boolean;
  totalHits: number;
  onFetchMoreRecords: (() => void) | undefined;
}

/**
 * Checks if more records can be loaded and returns a handler for it
 */
export const useFetchMoreRecords = (): UseFetchMoreRecordsResult => {
  const dataStateContainer = useCurrentTabDataStateContainer();
  const documents$ = dataStateContainer.data$.documents$;
  const totalHits$ = dataStateContainer.data$.totalHits$;
  const documentState = useDataState(documents$);
  const totalHitsState = useDataState(totalHits$);

  const isMoreDataLoading = documentState.fetchStatus === FetchStatus.LOADING_MORE;

  const totalHits = totalHitsState.result || 0;
  // A streamed ES|QL result can be continued once its stream has finished (the status is
  // COMPLETE) and the server said there are more pages, handing out the id to read them with.
  const { esqlStream } = documentState;
  const canFetchMoreEsqlRecords =
    documentState.fetchStatus === FetchStatus.COMPLETE &&
    Boolean(esqlStream?.streamId) &&
    esqlStream?.complete === false;
  const canFetchMoreRecords =
    Boolean(documentState.pagination?.hasNextPage(totalHits)) || canFetchMoreEsqlRecords;

  const onFetchMoreRecords = useMemo(
    () =>
      canFetchMoreRecords
        ? () => {
            dataStateContainer.fetchMore();
          }
        : undefined,
    [canFetchMoreRecords, dataStateContainer]
  );

  return {
    isMoreDataLoading,
    totalHits,
    onFetchMoreRecords,
  };
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo, useState } from 'react';
import type { Pagination } from '@elastic/eui';
import { useQuery } from '@kbn/react-query';
import { useIsMounted } from '@kbn/securitysolution-hook-utils';

import type { MaybeImmutable } from '@kbn/security-solution-endpoint-common';
import type { ServerApiError } from '../../../../common/types';
import {
  MANAGEMENT_DEFAULT_SORT_FIELD,
  MANAGEMENT_DEFAULT_SORT_ORDER,
  MANAGEMENT_PAGE_SIZE_OPTIONS,
} from '../../../common/constants';
import { useUrlParams } from '../../../hooks/use_url_params';
import type { ExceptionsListApiClient } from '../../../services/exceptions_list/exceptions_list_api_client';
import type { ArtifactListPageUrlParams } from '../types';
import type { ArtifactEnabledStatus } from '../../../common/utils';
import { useKueryFromExceptionsSearchFilter } from './use_kuery_from_exceptions_search_filter';
import { useListArtifact } from '../../../hooks/artifacts';
import { paginationFromUrlParams } from '../../../hooks/use_url_pagination';

type WithArtifactListDataInterface = ReturnType<typeof useListArtifact> & {
  /**
   * Set to true during initialization of the page until it can be determined if either data exists.
   * This should drive the showing of the overall page loading state if set to `true`
   */
  isPageInitializing: boolean;

  /**
   * Indicates if the exception list has any data at all (regardless of filters the user might have used)
   */
  doesDataExist: boolean;

  /**
   * The UI pagination data based on the data retrieved for the list
   */
  uiPagination: Pagination;
};

export const useWithArtifactListData = (
  apiClient: ExceptionsListApiClient,
  searchableFields: MaybeImmutable<string[]>,
  sortableFields: MaybeImmutable<string[]> = [],
  enabledStatus?: ArtifactEnabledStatus
): WithArtifactListDataInterface => {
  const isMounted = useIsMounted();

  const { urlParams } = useUrlParams<ArtifactListPageUrlParams>();
  const {
    filter,
    includedPolicies,
    sortField: sortFieldParam,
    sortOrder: sortOrderParam,
  } = urlParams;

  // Not using `useUrlPagination`: its state lags one render behind the URL, which would send
  // a request with the new filter/sort but the old page.
  const { page, pageSize } = useMemo(() => paginationFromUrlParams(urlParams), [urlParams]);

  // Used to determine if the `does data exist` check should be done.
  const kuery = useKueryFromExceptionsSearchFilter(
    filter,
    searchableFields,
    includedPolicies,
    enabledStatus
  );

  const {
    data: doesDataExist,
    isFetching: isLoadingDataExists,
    refetch: checkIfDataExists,
  } = useQuery<boolean, ServerApiError>(
    ['does-data-exists', apiClient],
    async () => apiClient.hasData(),
    {
      enabled: true,
      keepPreviousData: true,
      refetchOnWindowFocus: false,
    }
  );

  const [uiPagination, setUiPagination] = useState<Pagination>({
    totalItemCount: 0,
    pageSize,
    pageSizeOptions: [...MANAGEMENT_PAGE_SIZE_OPTIONS],
    pageIndex: page - 1,
  });

  const [isPageInitializing, setIsPageInitializing] = useState(true);

  const requestedSortField = sortFieldParam || MANAGEMENT_DEFAULT_SORT_FIELD;
  const sortField =
    sortableFields.length > 0 && !sortableFields.includes(requestedSortField)
      ? MANAGEMENT_DEFAULT_SORT_FIELD
      : requestedSortField;
  const sortOrder =
    sortOrderParam && ['asc', 'desc'].includes(sortOrderParam)
      ? sortOrderParam
      : MANAGEMENT_DEFAULT_SORT_ORDER;

  const listDataRequest = useListArtifact(
    apiClient,
    {
      page,
      perPage: pageSize,
      filter,
      policies: includedPolicies ? includedPolicies.split(',') : [],
      enabledStatus,
      sortField,
      sortOrder,
    },
    searchableFields
  );

  const {
    data: listData,
    isFetching: isLoadingListData,
    error: listDataError,
    isSuccess: isSuccessListData,
  } = listDataRequest;

  // Once we know if data exists, update the page initializing state.
  // This should only ever happen at most once;
  useEffect(() => {
    if (isMounted()) {
      if (isPageInitializing && !isLoadingDataExists) {
        setIsPageInitializing(false);
      }
    }
  }, [isLoadingDataExists, isMounted, isPageInitializing]);

  // Update the uiPagination once the query succeeds. Page and total must come from the same
  // response, otherwise page correction could run against the total of a different result set.
  useEffect(() => {
    if (isMounted() && listData && !isLoadingListData && isSuccessListData) {
      setUiPagination((prevState) => {
        return {
          ...prevState,
          pageIndex: listData.page - 1,
          pageSize: listData.per_page,
          totalItemCount: listData.total,
        };
      });
    }
  }, [isLoadingListData, isMounted, isSuccessListData, listData]);

  // Keep the `doesDataExist` updated if we detect that list data result total is zero.
  // Anytime:
  //      1. the list data total is 0
  //      2. and page is 1
  //      3. and filter is empty
  //      4. and doesDataExists is `true`
  //  >> check if data exists again
  // OR, Anytime:
  //      1. `doesDataExists` is `false`,
  //      2. and page is 1
  //      3. and filter is empty
  //      4. the list data total is > 0
  //  >> Check if data exists again (which should return true
  useEffect(() => {
    if (
      isMounted() &&
      !isLoadingListData &&
      !isLoadingDataExists &&
      !listDataError &&
      String(page) === '1' &&
      !kuery &&
      // flow when there the last item on the list gets deleted,
      // and list goes back to being empty
      ((listData && listData.total === 0 && doesDataExist) ||
        // Flow when the list starts off empty and the first item is added
        (listData && listData.total > 0 && !doesDataExist))
    ) {
      checkIfDataExists();
    }
  }, [
    checkIfDataExists,
    doesDataExist,
    filter,
    includedPolicies,
    isLoadingDataExists,
    isLoadingListData,
    isMounted,
    kuery,
    listData,
    listDataError,
    page,
  ]);

  return useMemo(
    () => ({
      isPageInitializing,
      doesDataExist: doesDataExist ?? false,
      uiPagination,
      ...listDataRequest,
    }),
    [doesDataExist, isPageInitializing, listDataRequest, uiPagination]
  );
};

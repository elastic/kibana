/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo } from 'react';

import { MAX_USER_ACTIONS_PER_PAGE } from '../../../../common/constants';
import { useInfiniteFindCaseUserActions } from '../../../containers/use_infinite_find_case_user_actions';
import type { UserActivityParams } from '../../user_actions_activity_bar/types';

interface UserActionsPagination {
  userActivityQueryParams: UserActivityParams;
  caseId: string;
  showAll?: boolean;
}

export const useUserActionsPagination = ({
  userActivityQueryParams,
  caseId,
  showAll = false,
}: UserActionsPagination) => {
  const queryParams = useMemo(
    () =>
      showAll
        ? { ...userActivityQueryParams, perPage: MAX_USER_ACTIONS_PER_PAGE }
        : userActivityQueryParams,
    [showAll, userActivityQueryParams]
  );

  const {
    data: caseInfiniteUserActionsData,
    isLoading: isLoadingInfiniteUserActions,
    isError,
    isPreviousData,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useInfiniteFindCaseUserActions(caseId, queryParams, true, showAll);

  // Stops on a failed page, so a server error cannot loop. The "N more activities" row stays as the retry.
  // Previous data has the old page size, so its next page would be the wrong one.
  useEffect(() => {
    if (showAll && hasNextPage && !isFetchingNextPage && !isError && !isPreviousData) {
      fetchNextPage();
    }
  }, [showAll, hasNextPage, isFetchingNextPage, isError, isPreviousData, fetchNextPage]);

  const infinitePages = useMemo(
    () =>
      isLoadingInfiniteUserActions || !caseInfiniteUserActionsData?.pages
        ? []
        : caseInfiniteUserActionsData.pages,
    [caseInfiniteUserActionsData, isLoadingInfiniteUserActions]
  );

  const remainingActionCount = useMemo(() => {
    if (!caseInfiniteUserActionsData?.pages?.length) {
      return 0;
    }

    const lastPageData =
      caseInfiniteUserActionsData.pages[caseInfiniteUserActionsData.pages.length - 1];
    const loadedCount = caseInfiniteUserActionsData.pages.reduce(
      (sum, page) => sum + page.userActions.length,
      0
    );

    return Math.max(lastPageData.total - loadedCount, 0);
  }, [caseInfiniteUserActionsData]);

  // The `total` reported by the API reflects the current type/author/search
  // filters, unlike `userActionsStats` which is always unfiltered. It's the
  // same across all fetched pages, so the first one is enough.
  const total = caseInfiniteUserActionsData?.pages?.[0]?.total ?? 0;

  return {
    isLoadingInfiniteUserActions,
    infinitePages,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
    remainingActionCount,
    total,
  };
};

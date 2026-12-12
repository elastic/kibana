/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo } from 'react';

import { useInfiniteFindCaseUserActions } from '../../../containers/use_infinite_find_case_user_actions';
import type { InternalFindCaseUserActions } from '../../../../common/ui/types';
import type { UserActivityParams } from '../../user_actions_activity_bar/types';

interface UserActionsPagination {
  userActivityQueryParams: UserActivityParams;
  caseId: string;
}

export const useUserActionsPagination = ({
  userActivityQueryParams,
  caseId,
}: UserActionsPagination) => {
  const {
    data: caseInfiniteUserActionsData,
    isLoading: isLoadingInfiniteUserActions,
    isError: isErrorInfiniteUserActions,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useInfiniteFindCaseUserActions(caseId, userActivityQueryParams, true);

  useEffect(() => {
    if (
      userActivityQueryParams.showAll &&
      hasNextPage &&
      !isFetchingNextPage &&
      !isErrorInfiniteUserActions
    ) {
      void fetchNextPage();
    }
  }, [
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    userActivityQueryParams.showAll,
    caseInfiniteUserActionsData,
    isErrorInfiniteUserActions,
  ]);

  const infinitePages = useMemo<InternalFindCaseUserActions[]>(() => {
    if (!caseInfiniteUserActionsData?.pages?.length || isLoadingInfiniteUserActions) {
      return [];
    }

    return caseInfiniteUserActionsData.pages;
  }, [caseInfiniteUserActionsData, isLoadingInfiniteUserActions]);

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

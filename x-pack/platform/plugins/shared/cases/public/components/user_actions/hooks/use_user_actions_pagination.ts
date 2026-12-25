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
    isFetching,
    isFetchingNextPage,
    isPreviousData,
  } = useInfiniteFindCaseUserActions(caseId, userActivityQueryParams, true);

  useEffect(() => {
    if (
      userActivityQueryParams.showAll &&
      hasNextPage &&
      !isFetching &&
      !isErrorInfiniteUserActions
    ) {
      void fetchNextPage();
    }
  }, [
    hasNextPage,
    isFetching,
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

  // Follows the active filters (unlike `userActionsStats`) and is the same on every page.
  const total = caseInfiniteUserActionsData?.pages?.[0]?.total ?? 0;

  const remainingActionCount = useMemo(() => {
    if (!caseInfiniteUserActionsData?.pages?.length) {
      return 0;
    }

    const loadedCount = caseInfiniteUserActionsData.pages.reduce(
      (sum, page) => sum + page.userActions.length,
      0
    );

    return Math.max(total - loadedCount, 0);
  }, [caseInfiniteUserActionsData, total]);

  return {
    isLoadingInfiniteUserActions,
    isErrorInfiniteUserActions,
    infinitePages,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    isPreviousData: Boolean(isPreviousData),
    remainingActionCount,
    total,
  };
};

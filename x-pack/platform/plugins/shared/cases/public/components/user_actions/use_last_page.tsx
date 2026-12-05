/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { assertNever } from '@elastic/eui';
import { useMemo } from 'react';

import type { CaseUserActionsStats } from '../../containers/types';
import type { UserActivityParams } from '../user_actions_activity_bar/types';
import { hasNonTypeActivityFilter } from '../user_actions_activity_bar/utils';

export const useLastPage = ({
  userActivityQueryParams,
  userActionsStats,
  showAll = false,
}: {
  userActivityQueryParams: UserActivityParams;
  userActionsStats: CaseUserActionsStats;
  showAll?: boolean;
}) => {
  const lastPage = useMemo(() => {
    // The infinite query loads every page itself when the whole feed is shown.
    if (!userActionsStats || showAll) {
      return 1;
    }

    // When a non-type filter is set, `userActionsStats` no longer
    // reflects the filtered totals, so the split pagination (infinite pages
    // 1..N-1 + a separately fetched last page N) can't be computed from it.
    // Returning 1 here disables the separate last-page fetch and lets the
    // infinite query alone paginate through the filtered results using the
    // `total` returned by the API.
    if (hasNonTypeActivityFilter(userActivityQueryParams)) {
      return 1;
    }

    const perPage = userActivityQueryParams.perPage;
    let lastPageType = 1;

    switch (userActivityQueryParams.type) {
      case 'action':
        // Must match the server `buildActionFilter`.
        lastPageType = Math.ceil(
          (userActionsStats.total - userActionsStats.totalCommentCreations) / perPage
        );
        break;
      case 'user':
        lastPageType = Math.ceil(userActionsStats.totalCommentCreations / perPage || 1);
        break;
      case 'all':
        lastPageType = Math.ceil(userActionsStats.total / perPage);
        break;
      default:
        return assertNever(userActivityQueryParams.type);
    }

    return Math.max(lastPageType, 1);
  }, [userActionsStats, userActivityQueryParams, showAll]);

  return { lastPage };
};

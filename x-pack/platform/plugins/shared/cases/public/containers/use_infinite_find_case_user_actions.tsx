/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef } from 'react';
import { useInfiniteQuery } from '@kbn/react-query';
import type { InternalFindCaseUserActions, CaseUserActionTypeWithAll } from '../../common/ui/types';
import type { UserActionFindRequestSources } from '../../common/types/api';
import { findCaseUserActions } from './api';
import type { ServerError } from '../types';
import { useCasesToast } from '../common/use_cases_toast';
import {
  isShowAllSwitch,
  isSingleActivityList,
} from '../components/user_actions_activity_bar/utils';
import { ERROR_TITLE } from './translations';
import { casesQueriesKeys } from './constants';

export const useInfiniteFindCaseUserActions = (
  caseId: string,
  params: {
    type: CaseUserActionTypeWithAll;
    sortOrder: 'asc' | 'desc';
    perPage: number;
    showAll?: boolean;
    search?: string;
    authors?: string[];
    sources?: UserActionFindRequestSources[];
  },
  isEnabled: boolean
) => {
  const { showErrorToast } = useCasesToast();
  const abortCtrlRef = new AbortController();

  // When a non-type filter is set, `useLastPage` doesn't fetch a
  // separate last page (its totals aren't reliable for filtered results), so
  // the infinite query needs to fetch every page itself, including the last.
  // `showAll` asks for the same single list.
  const shouldFetchAllPages = isSingleActivityList(params);

  // The params of the rows on screen.
  const shownParamsRef = useRef(params);

  const query = useInfiniteQuery<InternalFindCaseUserActions, ServerError>(
    casesQueriesKeys.caseUserActionsInfinite(caseId, params),
    async ({ pageParam = 1 }) => {
      return findCaseUserActions(caseId, { ...params, page: pageParam }, abortCtrlRef.signal);
    },
    {
      enabled: isEnabled,
      // Show all only changes the page size: keep the rows on screen until its first page arrives.
      // A filter change still shows the loading state, so old matches never pass for new ones.
      keepPreviousData: isShowAllSwitch(shownParamsRef.current, params),
      // A whole-feed refetch can be 100 requests, too much for every return to the browser tab.
      refetchOnWindowFocus: !shouldFetchAllPages,
      onError: (error: ServerError) => {
        showErrorToast(error, { title: ERROR_TITLE });
      },
      getNextPageParam: (lastPage, pages) => {
        const initialTotal = pages[0].total;
        const lastPageNumber = Math.ceil(initialTotal / lastPage.perPage);
        // here last page fetching is skipped because last page is fetched separately using useQuery hook
        const lastFetchablePage = shouldFetchAllPages ? lastPageNumber : lastPageNumber - 1;
        if (lastPage.page < lastFetchablePage) {
          return lastPage.page + 1;
        }
        return undefined;
      },
    }
  );

  const { isPreviousData } = query;
  useEffect(() => {
    if (!isPreviousData) {
      shownParamsRef.current = params;
    }
  }, [isPreviousData, params]);

  return query;
};

export type UseInfiniteFindCaseUserActions = ReturnType<typeof useInfiniteFindCaseUserActions>;

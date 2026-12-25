/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiEmptyPrompt,
  EuiFlexItem,
  EuiIllustration,
  EuiSkeletonText,
  useEuiTheme,
} from '@elastic/eui';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { notFound } from '@elastic/eui-illustrations';
import { AddComment } from '../add_comment';
import { useCaseViewParams } from '../../common/navigation';
import type { UserActionTreeProps } from './types';
import { useUserActionsHandler } from './use_user_actions_handler';
import { NEW_COMMENT_ID } from './constants';
import { hasActiveUserActivityFilter } from '../user_actions_activity_bar/utils';
import { UserActionsList } from './user_actions_list';
import { useUserActionsPagination } from './hooks/use_user_actions_pagination';
import { useLastPageUserActions } from './use_user_actions_last_page';
import { useLastPage } from './use_last_page';
import { useUserPermissions } from './use_user_permissions';
import { useBuildUserActions } from './hooks/use_build_user_actions';
import { useBuilderContext } from './hooks/use_builder_context';
import { useCommentsList } from './hooks/use_comments_list';
import { useRegisterActivityFeedCount } from './activity_collapse_context';
import { NO_SEARCH_RESULTS_BODY, NO_SEARCH_RESULTS_TITLE } from './translations';
import { useGetCaseConnectors } from '../../containers/use_get_case_connectors';
import { useGetCaseUsers } from '../../containers/use_get_case_users';
import { useGetCaseConfiguration } from '../../containers/configure/use_get_case_configuration';
import { useGetCurrentUserProfile } from '../../containers/user_profiles/use_get_current_user_profile';
import { parseCaseUsers } from '../utils';

export type UserActionsProps = Omit<
  UserActionTreeProps,
  'currentUserProfile' | 'caseConnectors' | 'userProfiles' | 'casesConfiguration'
>;

export const UserActions = React.memo((props: UserActionsProps) => {
  const {
    data: caseData,
    statusActionButton,
    attachActionButton,
    userActivityQueryParams,
    userActionsStats,
    onShowAllActivities,
  } = props;
  const { detailName: caseId } = useCaseViewParams();

  const { data: caseConnectors = {} } = useGetCaseConnectors(caseData.id);
  const { data: caseUsers } = useGetCaseUsers(caseData.id);
  const { data: casesConfiguration } = useGetCaseConfiguration();
  const { data: currentUserProfile } = useGetCurrentUserProfile();
  const { userProfiles } = useMemo(
    () => parseCaseUsers({ caseUsers, createdBy: caseData.createdBy }),
    [caseUsers, caseData.createdBy]
  );

  const { lastPage } = useLastPage({ userActivityQueryParams, userActionsStats });

  const {
    infinitePages,
    isLoadingInfiniteUserActions,
    isErrorInfiniteUserActions,
    hasNextPage: hasNextInfinitePage,
    isFetchingNextPage: isFetchingNextInfinitePage,
    fetchNextPage,
    isPreviousData: isLoadingShowAll,
    remainingActionCount: notLoadedByInfiniteQueryCount,
    total: totalFilteredUserActions,
  } = useUserActionsPagination({
    userActivityQueryParams,
    caseId: caseData.id,
  });

  // While show all loads its first page, the feed keeps its old rows and its "Show N more" row.
  const hasNextPage = Boolean(hasNextInfinitePage) || isLoadingShowAll;
  const isFetchingNextPage = isFetchingNextInfinitePage || isLoadingShowAll;

  const hasActiveFilter = hasActiveUserActivityFilter(userActivityQueryParams);
  const showNoResults =
    hasActiveFilter && !isLoadingInfiniteUserActions && totalFilteredUserActions === 0;

  const { euiTheme } = useEuiTheme();

  const { isLoadingLastPageUserActions, lastPagePages: currentLastPagePages } =
    useLastPageUserActions({
      userActivityQueryParams,
      caseId: caseData.id,
      lastPage,
    });

  // Show all turns the last-page query off, so keep its rows until the infinite query has every page.
  // They all belong to its final page, so no row shows twice.
  const isLoadingAllPages = Boolean(userActivityQueryParams.showAll) && hasNextPage;
  const shownLastPagePagesRef = useRef(currentLastPagePages);
  useEffect(() => {
    if (!isLoadingAllPages) {
      shownLastPagePagesRef.current = currentLastPagePages;
    }
  }, [isLoadingAllPages, currentLastPagePages]);
  const lastPagePages = isLoadingAllPages ? shownLastPagePagesRef.current : currentLastPagePages;

  // Show all is already on when one of its pages failed, so asking again retries that page.
  const showAllActivities = useCallback(() => {
    if (userActivityQueryParams.showAll && isErrorInfiniteUserActions) {
      void fetchNextPage({ cancelRefetch: false });
    } else {
      onShowAllActivities();
    }
  }, [
    userActivityQueryParams.showAll,
    isErrorInfiniteUserActions,
    fetchNextPage,
    onShowAllActivities,
  ]);

  const { getCanAddUserComments } = useUserPermissions();
  const shouldShowCommentEditor = getCanAddUserComments(userActivityQueryParams);

  const actionsHandler = useUserActionsHandler();

  const {
    commentRefs,
    handleManageMarkdownEditId,
    handleManageQuote,
    handleUpdate,
    loadingCommentIds,
    manageMarkdownEditIds,
    selectedOutlineCommentId,
    handleOutlineComment,
    handleDeleteComment,
  } = actionsHandler;

  const builderContext = useBuilderContext({
    caseData,
    casesConfiguration,
    caseConnectors,
    userProfiles,
    currentUserProfile,
    manageMarkdownEditIds,
    selectedOutlineCommentId,
    loadingCommentIds,
    handleOutlineComment,
    handleDeleteComment,
  });

  const builtInfiniteActions = useBuildUserActions({ pages: infinitePages, builderContext });

  const builtLastPageActions = useBuildUserActions({ pages: lastPagePages, builderContext });

  const commentEditor = useMemo(
    () => (
      <AddComment
        id={NEW_COMMENT_ID}
        caseId={caseId}
        ref={(element) => (commentRefs.current[NEW_COMMENT_ID] = element)}
        onCommentPosted={handleUpdate}
        onCommentSaving={handleManageMarkdownEditId.bind(null, NEW_COMMENT_ID)}
        showLoading={false}
        statusActionButton={statusActionButton}
        attachActionButton={attachActionButton}
      />
    ),
    [
      caseId,
      handleUpdate,
      handleManageMarkdownEditId,
      statusActionButton,
      attachActionButton,
      commentRefs,
    ]
  );

  const lastPageUserActionsCount = lastPagePages.reduce(
    (count, { userActions }) => count + userActions.length,
    0
  );
  const remainingActionCount = Math.max(
    notLoadedByInfiniteQueryCount - lastPageUserActionsCount,
    0
  );

  useRegisterActivityFeedCount({
    hidden: isLoadingLastPageUserActions ? 0 : remainingActionCount,
    total: totalFilteredUserActions,
  });

  // The last row above "Show N more" when it was clicked: focus moves to the row after it.
  const [lastRowBeforeLoad, setLastRowBeforeLoad] = useState<string | null>(null);
  const handleLoadMore = useCallback(() => {
    setLastRowBeforeLoad(builtInfiniteActions.at(-1)?.actionId ?? null);
    showAllActivities();
  }, [builtInfiniteActions, showAllActivities]);
  const clearRowToFocus = useCallback(() => setLastRowBeforeLoad(null), []);

  const rowToFocus = useMemo(() => {
    if (lastRowBeforeLoad == null || isLoadingShowAll) {
      return undefined;
    }
    const index = builtInfiniteActions.findIndex(({ actionId }) => actionId === lastRowBeforeLoad);
    return index < 0 ? undefined : builtInfiniteActions[index + 1]?.actionId;
  }, [lastRowBeforeLoad, isLoadingShowAll, builtInfiniteActions]);

  // Everything loaded and no row follows the remembered one, so there is nothing to focus.
  useEffect(() => {
    if (lastRowBeforeLoad != null && !hasNextPage && rowToFocus == null) {
      clearRowToFocus();
    }
  }, [lastRowBeforeLoad, hasNextPage, rowToFocus, clearRowToFocus]);

  const allComments = useCommentsList({
    builtInfiniteActions,
    builtLastPageActions,
    hasNextPage,
    remainingActionCount,
    onShowAllActivities: handleLoadMore,
    isFetchingNextPage,
    shouldShowCommentEditor,
    currentUserProfile,
    commentEditor,
  });

  return (
    <EuiSkeletonText
      lines={8}
      data-test-subj="user-actions-loading"
      isLoading={
        isLoadingLastPageUserActions ||
        loadingCommentIds.includes(NEW_COMMENT_ID) ||
        isLoadingInfiniteUserActions
      }
    >
      <EuiFlexItem>
        {showNoResults && (
          <EuiEmptyPrompt
            data-test-subj="user-actions-no-search-results"
            layout="horizontal"
            color="transparent"
            css={{ paddingBlockStart: euiTheme.size.xxl }}
            icon={
              <EuiIllustration
                type={notFound}
                alt=""
                fullWidth={false}
                style={{ maxInlineSize: 160 }}
              />
            }
            title={<h2>{NO_SEARCH_RESULTS_TITLE}</h2>}
            body={<p>{NO_SEARCH_RESULTS_BODY}</p>}
          />
        )}
        {/*
          Rendered regardless of `showNoResults`: when filtered out, the
          infinite/last-page action lists are empty, so this only contributes
          the "add comment" editor entry (when allowed), keeping it usable
          even when the current filters match no user actions.
        */}
        <UserActionsList
          comments={allComments}
          caseData={caseData}
          userProfiles={userProfiles}
          commentRefs={commentRefs}
          handleManageQuote={handleManageQuote}
          actionsHandler={actionsHandler}
          hasHiddenActivities={hasNextPage}
          onShowAllActivities={showAllActivities}
          rowToFocus={rowToFocus}
          onRowFocusDone={clearRowToFocus}
        />
      </EuiFlexItem>
    </EuiSkeletonText>
  );
});

UserActions.displayName = 'UserActions';

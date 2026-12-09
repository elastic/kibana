/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';

import type { CurrentUserProfile } from '../../types';
import type { EuiCommentPropsWithActionId } from '../types';
import { UserToolTip } from '../../user_profiles/user_tooltip';
import { Username } from '../../user_profiles/username';
import { CaseUserAvatar } from '../../user_profiles/user_avatar';
import { ADD_COMMENT_ACTION_ID } from '../constants';
import { ShowMoreActivities } from '../show_more_activities';
import * as i18n from '../translations';

interface UseCommentsListArgs {
  builtInfiniteActions: EuiCommentPropsWithActionId[];
  builtLastPageActions: EuiCommentPropsWithActionId[];
  hasNextPage: boolean | undefined;
  remainingActionCount: number;
  fetchNextPage: (() => void) | undefined;
  isFetchingNextPage: boolean;
  shouldShowCommentEditor: boolean;
  currentUserProfile: CurrentUserProfile;
  commentEditor: React.ReactNode;
}

export const useCommentsList = ({
  builtInfiniteActions,
  builtLastPageActions,
  hasNextPage,
  remainingActionCount,
  fetchNextPage,
  isFetchingNextPage,
  shouldShowCommentEditor,
  currentUserProfile,
  commentEditor,
}: UseCommentsListArgs): EuiCommentPropsWithActionId[] => {
  const handleShowMore = useCallback(() => {
    if (fetchNextPage) {
      fetchNextPage();
    }
  }, [fetchNextPage]);

  return useMemo<EuiCommentPropsWithActionId[]>(() => {
    const items: EuiCommentPropsWithActionId[] = [...builtInfiniteActions];

    if (hasNextPage) {
      items.push({
        actionId: 'show-more-activities',
        username: '',
        'data-test-subj': 'cases-show-more-user-actions-wrapper',
        timelineAvatar: 'listBullet',
        timelineAvatarAriaLabel: i18n.SHOW_MORE_ACTIVITIES_ARIA,
        className: 'showMoreActivities',
        verticalAlign: 'center',
        children: (
          <ShowMoreActivities
            count={remainingActionCount}
            onClick={handleShowMore}
            isLoading={isFetchingNextPage}
          />
        ),
      });
    }

    items.push(...builtLastPageActions);

    if (shouldShowCommentEditor) {
      items.push({
        actionId: ADD_COMMENT_ACTION_ID,
        username: (
          <UserToolTip userInfo={currentUserProfile}>
            <Username userInfo={currentUserProfile} />
          </UserToolTip>
        ),
        'data-test-subj': 'add-comment',
        timelineAvatar: <CaseUserAvatar size="m" userInfo={currentUserProfile} />,
        className: 'isEdit',
        children: commentEditor,
      });
    }

    return items;
  }, [
    builtInfiniteActions,
    hasNextPage,
    remainingActionCount,
    handleShowMore,
    isFetchingNextPage,
    builtLastPageActions,
    shouldShowCommentEditor,
    currentUserProfile,
    commentEditor,
  ]);
};

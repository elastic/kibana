/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiThemeComputed } from '@elastic/eui';
import {
  EuiButtonIcon,
  EuiComment,
  EuiFlexGroup,
  EuiFlexItem,
  EuiTimeline,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';

import React, { useEffect, useMemo } from 'react';

import type { UserProfileWithAvatar } from '@kbn/user-profile-components';
import { scaledMarkdownImages } from '../utils';
import type { CaseUI } from '../../containers/types';
import type { AddCommentRefObject } from '../add_comment';
import type { UserActionMarkdownRefObject } from './markdown_form';
import type { UseUserActionsHandler } from './use_user_actions_handler';
import type { UserActivityComment } from './types';
import { useCasesContext } from '../cases_context/use_cases_context';
import { CommentRenderingProvider } from './comment/comment_rendering_context';
import { useHighlightLinkedComment } from './hooks/use_highlight_linked_comment';
import { CollapsedActivityPreview } from './collapsed_activity_preview';
import { useRegisterActivityCollapseControls } from './activity_collapse_context';
import { getActivityKey, useVirtualizedFeed } from './hooks/use_virtualized_feed';
import * as i18n from './translations';

const getCommentListCss = (euiTheme: EuiThemeComputed<{}>) => css`
  & .userAction__comment.outlined .euiCommentEvent {
    outline: solid 5px ${euiTheme.colors.borderBaseSubdued};
    margin: 0.5em;
    transition: 0.8s;
  }

  ${scaledMarkdownImages}

  & .draftFooter {
    & .euiCommentEvent__body {
      padding: 0;
    }
  }

  & .euiComment.isEdit {
    & .euiCommentEvent {
      border: none;
      box-shadow: none;
    }

    & .euiCommentEvent__body {
      padding: 0;
    }

    & .euiCommentEvent__header {
      display: none;
    }
  }

  /* The header controls arrive from two places — the collapse toggle added below, and the copy-link
     and kebab built by the shared (non-redesign) builders, which space themselves with their own
     gutter. Only the gap is normalised here; all three keep EuiButtonIcon's default primary colour,
     which is what the copy-link and kebab have always used. */
  & .euiCommentEvent__headerActions {
    align-items: center;
    gap: ${euiTheme.size.xs};

    & .euiFlexGroup {
      gap: ${euiTheme.size.xs};
    }
  }

  & .comment-action.empty-comment [class*='euiCommentEvent-regular'] {
    box-shadow: none;
    .euiCommentEvent__header {
      padding: ${euiTheme.size.m} ${euiTheme.size.s};
      border-bottom: 0;
    }
  }
`;

export interface UserActionListProps {
  comments: UserActivityComment[];
  commentRefs: React.MutableRefObject<
    Record<string, AddCommentRefObject | UserActionMarkdownRefObject | null | undefined>
  >;
  handleManageQuote: (quote: string) => void;
  caseData: CaseUI;
  userProfiles: Map<string, UserProfileWithAvatar>;
  actionsHandler: UseUserActionsHandler;
  /** True while activities sit behind the "N more activities" row. */
  hasNextPage?: boolean;
  onShowAll?: (showAll: boolean) => void;
}

export const UserActionsList = React.memo(
  ({
    comments,
    caseData,
    userProfiles,
    commentRefs,
    handleManageQuote,
    actionsHandler,
    hasNextPage = false,
    onShowAll,
  }: UserActionListProps) => {
    const { owner } = useCasesContext();
    const { euiTheme } = useEuiTheme();
    // Collapse all sets the default, so rows that load afterwards arrive collapsed too. Rows toggled
    // by hand are the exceptions to it.
    const [collapseState, setCollapseState] = React.useState<{
      collapsedByDefault: boolean;
      toggledIds: Set<string>;
    }>(() => ({ collapsedByDefault: false, toggledIds: new Set() }));
    const isActivityCollapsed = React.useCallback(
      (id: string) => collapseState.collapsedByDefault !== collapseState.toggledIds.has(id),
      [collapseState]
    );

    const {
      loadingCommentIds,
      selectedOutlineCommentId,
      manageMarkdownEditIds,
      handleManageMarkdownEditId,
      handleOutlineComment,
      handleSaveComment,
      handleDeleteComment,
      scrollToActivityRef,
    } = actionsHandler;

    const toggleComment = React.useCallback((commentId: string) => {
      setCollapseState(({ collapsedByDefault, toggledIds }) => {
        const nextToggledIds = new Set(toggledIds);
        if (nextToggledIds.has(commentId)) {
          nextToggledIds.delete(commentId);
        } else {
          nextToggledIds.add(commentId);
        }
        return { collapsedByDefault, toggledIds: nextToggledIds };
      });
    }, []);

    // Keyed by activity, not by position: loading a page shifts every row below it.
    const collapsibleCommentIds = useMemo(
      () =>
        new Set(
          comments.flatMap((comment, index) =>
            comment.children != null &&
            comment.className !== 'isEdit' &&
            comment.className !== 'showMoreActivities'
              ? [getActivityKey(comment, index)]
              : []
          )
        ),
      [comments]
    );

    const collapsibleComments = useMemo(
      () =>
        comments.map(({ activityId, ...comment }, index) => {
          const commentId = getActivityKey({ activityId }, index);
          if (!collapsibleCommentIds.has(commentId)) {
            return comment;
          }

          const isCollapsed = isActivityCollapsed(commentId);
          const toggleLabel = isCollapsed ? i18n.EXPAND_ACTIVITY : i18n.COLLAPSE_ACTIVITY;

          return {
            ...comment,
            // The toggle belongs beside the other per-activity controls in the header, not inside
            // the body: in the body it occupied a column of its own, pushed the content sideways,
            // and was left stranded next to nothing once the content was hidden.
            actions: (
              <EuiFlexGroup gutterSize="xs" responsive={false} alignItems="center">
                <EuiFlexItem grow={false}>
                  <EuiToolTip content={toggleLabel} disableScreenReaderOutput>
                    <EuiButtonIcon
                      aria-label={toggleLabel}
                      aria-expanded={!isCollapsed}
                      iconType={isCollapsed ? 'unfold' : 'fold'}
                      onClick={() => toggleComment(commentId)}
                      data-test-subj={`case-user-action-collapse-${index}`}
                    />
                  </EuiToolTip>
                </EuiFlexItem>
                {comment.actions ? <EuiFlexItem grow={false}>{comment.actions}</EuiFlexItem> : null}
              </EuiFlexGroup>
            ),
            // Collapsing to the header alone left the row saying nothing about what it holds, so a
            // collapsed activity keeps a cropped preview of its own body — the same bargain the
            // case description already strikes when collapsed.
            children: isCollapsed ? (
              <CollapsedActivityPreview
                onExpand={() => toggleComment(commentId)}
                data-test-subj={`case-user-action-preview-${index}`}
              >
                {comment.children}
              </CollapsedActivityPreview>
            ) : (
              comment.children
            ),
          };
        }),
      [comments, isActivityCollapsed, collapsibleCommentIds, toggleComment]
    );

    const hasCollapsibleComments = collapsibleCommentIds.size > 1;
    const allCollapsed =
      hasCollapsibleComments && [...collapsibleCommentIds].every((id) => isActivityCollapsed(id));
    // Hidden activities count as not expanded, so Expand all stays enabled until they are loaded.
    const allExpanded =
      !hasNextPage && [...collapsibleCommentIds].every((id) => !isActivityCollapsed(id));

    const collapseAll = React.useCallback(
      () => setCollapseState({ collapsedByDefault: true, toggledIds: new Set() }),
      []
    );
    const expandAll = React.useCallback(() => {
      setCollapseState({ collapsedByDefault: false, toggledIds: new Set() });
      onShowAll?.(true);
    }, [onShowAll]);

    // Published rather than rendered here: the pair belongs directly under the filter row, which is
    // where the attachments tab puts it. See ActivityCollapseControls.
    useRegisterActivityCollapseControls('feed', {
      canCollapse: hasCollapsibleComments,
      allCollapsed,
      allExpanded,
      collapseAll,
      expandAll,
    });

    const commentRenderingContext = useMemo(
      () => ({
        appId: owner[0] ?? '',
        caseData,
        userProfiles,
        commentRefs,
        manageMarkdownEditIds,
        selectedOutlineCommentId,
        loadingCommentIds,
        euiTheme,
        handleManageMarkdownEditId,
        handleSaveComment,
        handleManageQuote,
        handleDeleteComment,
      }),
      [
        owner,
        caseData,
        userProfiles,
        commentRefs,
        manageMarkdownEditIds,
        selectedOutlineCommentId,
        loadingCommentIds,
        euiTheme,
        handleManageMarkdownEditId,
        handleSaveComment,
        handleManageQuote,
        handleDeleteComment,
      ]
    );

    const { listRef, isVirtualized, virtualizer, scrollMargin } = useVirtualizedFeed({
      comments,
      gap: parseFloat(euiTheme.size.l),
      editingActivityIds: manageMarkdownEditIds,
    });

    const scrollToIndex = React.useCallback(
      (index: number) => virtualizer.scrollToIndex(index, { align: 'center' }),
      [virtualizer]
    );

    useEffect(() => {
      scrollToActivityRef.current = (id: string) => {
        const index = comments.findIndex(({ activityId }) => activityId === id);
        const isMounted = virtualizer.getVirtualItems().some((item) => item.index === index);
        if (!isVirtualized || index < 0 || isMounted) {
          return false;
        }
        scrollToIndex(index);
        return true;
      };
      return () => {
        scrollToActivityRef.current = undefined;
      };
    }, [scrollToActivityRef, comments, isVirtualized, virtualizer, scrollToIndex]);

    useHighlightLinkedComment({
      handleOutlineComment,
      comments,
      hasNextPage,
      onShowAll,
      scrollToIndex: isVirtualized ? scrollToIndex : undefined,
    });

    const renderRow = (index: number, style?: React.CSSProperties) => (
      <EuiComment
        key={getActivityKey(comments[index], index)}
        {...collapsibleComments[index]}
        data-activity-index={index}
        // Only some rows are mounted, so tell assistive tech the full size and position.
        aria-setsize={isVirtualized ? comments.length : undefined}
        aria-posinset={isVirtualized ? index + 1 : undefined}
        style={style}
      />
    );

    return (
      <CommentRenderingProvider value={commentRenderingContext}>
        <div ref={listRef}>
          <EuiTimeline
            css={getCommentListCss(euiTheme)}
            gutterSize="l"
            data-test-subj="user-actions-list"
            style={
              isVirtualized
                ? { position: 'relative', height: virtualizer.getTotalSize() }
                : undefined
            }
          >
            {isVirtualized
              ? virtualizer.getVirtualItems().map(({ index, start }) =>
                  renderRow(index, {
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${start - scrollMargin}px)`,
                  })
                )
              : collapsibleComments.map((_, index) => renderRow(index))}
          </EuiTimeline>
        </div>
      </CommentRenderingProvider>
    );
  }
);

UserActionsList.displayName = 'UserActionsList';

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiThemeComputed } from '@elastic/eui';
import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiToolTip,
  useEuiTheme,
  EuiComment,
  EuiTimeline,
} from '@elastic/eui';
import { css } from '@emotion/react';
import type { Range } from '@tanstack/react-virtual';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import { getScrollContainer } from '@kbn/core-chrome-layout';

import React, { useMemo } from 'react';

import type { UserProfileWithAvatar } from '@kbn/user-profile-components';
import { scaledMarkdownImages } from '../utils';
import type { CaseUI } from '../../containers/types';
import type { AddCommentRefObject } from '../add_comment';
import type { UserActionMarkdownRefObject } from './markdown_form';
import type { UseUserActionsHandler } from './use_user_actions_handler';
import type { EuiCommentPropsWithActionId } from './types';
import { useCasesContext } from '../cases_context/use_cases_context';
import { CommentRenderingProvider } from './comment/comment_rendering_context';
import { useHighlightLinkedComment } from './hooks/use_highlight_linked_comment';
import { useScrollMargin } from './hooks/use_scroll_margin';
import { CollapsedActivityPreview } from './collapsed_activity_preview';
import { useRegisterActivityCollapseControls } from './activity_collapse_context';
import { ADD_COMMENT_ACTION_ID, MAX_FULLY_RENDERED_ACTIVITIES } from './constants';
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
  comments: EuiCommentPropsWithActionId[];
  commentRefs: React.MutableRefObject<
    Record<string, AddCommentRefObject | UserActionMarkdownRefObject | null | undefined>
  >;
  handleManageQuote: (quote: string) => void;
  caseData: CaseUI;
  userProfiles: Map<string, UserProfileWithAvatar>;
  actionsHandler: UseUserActionsHandler;
  hasHiddenActivities: boolean;
  onShowAllActivities: () => void;
  /**
   * The `actionId` of a row to scroll to and focus, unless the user has moved focus elsewhere.
   * `onRowFocusDone` runs once the row has focus or focus was left alone.
   */
  rowToFocus?: string;
  onRowFocusDone?: () => void;
}

export const UserActionsList = React.memo(
  ({
    comments,
    caseData,
    userProfiles,
    commentRefs,
    handleManageQuote,
    actionsHandler,
    hasHiddenActivities,
    onShowAllActivities,
    rowToFocus,
    onRowFocusDone,
  }: UserActionListProps) => {
    const { owner } = useCasesContext();
    const { euiTheme } = useEuiTheme();
    const [collapsedCommentIds, setCollapsedCommentIds] = React.useState<Set<string>>(
      () => new Set()
    );

    const {
      loadingCommentIds,
      selectedOutlineCommentId,
      manageMarkdownEditIds,
      handleManageMarkdownEditId,
      handleOutlineComment,
      handleSaveComment,
      handleDeleteComment,
    } = actionsHandler;

    useHighlightLinkedComment({
      comments,
      hasHiddenActivities,
      handleOutlineComment,
      onShowAllActivities,
    });

    const toggleComment = React.useCallback((commentId: string) => {
      setCollapsedCommentIds((currentCollapsedCommentIds) => {
        const nextCollapsedCommentIds = new Set(currentCollapsedCommentIds);
        if (nextCollapsedCommentIds.has(commentId)) {
          nextCollapsedCommentIds.delete(commentId);
        } else {
          nextCollapsedCommentIds.add(commentId);
        }
        return nextCollapsedCommentIds;
      });
    }, []);

    // Some registered attachments share a data-test-subj because it identifies their attachment
    // type. Keep collapse state scoped to the rendered activity instead, so one attachment cannot
    // collapse another one of the same type.
    const collapsibleCommentIds = useMemo(
      () =>
        new Set(
          comments.flatMap((comment) =>
            comment.children != null &&
            comment.className !== 'isEdit' &&
            comment.className !== 'showMoreActivities'
              ? [`activity-${comment.actionId}`]
              : []
          )
        ),
      [comments]
    );

    const collapsibleComments = useMemo(
      () =>
        comments.map(({ actionId, linkId, ...comment }, index) => {
          const commentId = `activity-${actionId}`;
          if (!collapsibleCommentIds.has(commentId)) {
            return { commentId, ...comment };
          }

          const isCollapsed = collapsedCommentIds.has(commentId);
          const toggleLabel = isCollapsed ? i18n.EXPAND_ACTIVITY : i18n.COLLAPSE_ACTIVITY;

          return {
            commentId,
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
      [comments, collapsedCommentIds, collapsibleCommentIds, toggleComment]
    );

    const hasCollapsibleComments = collapsibleCommentIds.size > 1;
    const allCollapsed =
      hasCollapsibleComments &&
      [...collapsibleCommentIds].every((id) => collapsedCommentIds.has(id));
    const allExpanded =
      !hasHiddenActivities &&
      [...collapsibleCommentIds].every((id) => !collapsedCommentIds.has(id));

    const collapseAll = React.useCallback(
      () => setCollapsedCommentIds(new Set(collapsibleCommentIds)),
      [collapsibleCommentIds]
    );
    const expandAll = React.useCallback(() => {
      setCollapsedCommentIds(new Set());
      if (hasHiddenActivities) {
        onShowAllActivities();
      }
    }, [hasHiddenActivities, onShowAllActivities]);

    // Published rather than rendered here: the pair belongs directly under the filter row, which is
    // where the attachments tab puts it. See ActivityCollapseControls.
    useRegisterActivityCollapseControls('feed', {
      canCollapse: hasCollapsibleComments || hasHiddenActivities,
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

    const commentEditorIndex = useMemo(
      () => comments.findIndex(({ actionId }) => actionId === ADD_COMMENT_ACTION_ID),
      [comments]
    );
    const editedIndexes = useMemo(
      () =>
        comments.flatMap(({ linkId }, index) =>
          linkId != null && manageMarkdownEditIds.includes(linkId) ? [index] : []
        ),
      [comments, manageMarkdownEditIds]
    );
    // Quoting writes into the comment editor and an edited comment holds unsaved text, so their
    // rows stay mounted when they are out of view.
    const rangeExtractor = React.useCallback(
      (range: Range) => {
        const indexes = defaultRangeExtractor(range);
        const pinnedIndexes = [commentEditorIndex, ...editedIndexes].filter(
          (index) => index >= 0 && !indexes.includes(index)
        );
        return pinnedIndexes.length === 0
          ? indexes
          : [...new Set([...indexes, ...pinnedIndexes])].sort((a, b) => a - b);
      },
      [commentEditorIndex, editedIndexes]
    );

    // A short feed mounts every row, so the browser's find-in-page reaches all of them.
    const overscan =
      collapsibleComments.length <= MAX_FULLY_RENDERED_ACTIVITIES ? collapsibleComments.length : 5;

    const listRef = React.useRef<HTMLDivElement>(null);
    const scrollMargin = useScrollMargin(listRef);
    const rowVirtualizer = useVirtualizer({
      count: collapsibleComments.length,
      rangeExtractor,
      getScrollElement: getScrollContainer, // the page scrolls, not the list
      scrollMargin,
      estimateSize: () => 200, // guess of size
      overscan, // the number of items to render above and below the visible area
      gap: 24, // spacing between items in the virtualized list
      scrollPaddingStart: 120, // room for the sticky case header above a row that is scrolled to
    });

    const outlinedIndex = comments.findIndex(({ linkId }) => linkId === selectedOutlineCommentId);
    // The outlined row can be out of view and so not in the DOM; only the virtualizer can reach it.
    React.useEffect(() => {
      if (outlinedIndex >= 0) {
        rowVirtualizer.scrollToIndex(outlinedIndex, { align: 'start' });
      }
    }, [outlinedIndex, rowVirtualizer]);

    // EuiComment does not forward a ref, so the rows are found by their data-index attribute.
    React.useLayoutEffect(() => {
      listRef.current
        ?.querySelectorAll<HTMLLIElement>('ol > li[data-index]')
        .forEach((row) => rowVirtualizer.measureElement(row));
    });

    const focusCommentId = rowToFocus == null ? null : `activity-${rowToFocus}`;
    const focusIndex = collapsibleComments.findIndex(
      ({ commentId }) => commentId === focusCommentId
    );
    const scrolledToRowRef = React.useRef<string | null>(null);
    // The row is in the DOM only once the virtualizer renders it, so check after every render.
    React.useLayoutEffect(() => {
      if (focusIndex < 0 || focusCommentId == null) {
        return;
      }
      // Focus is still on "Show N more", or on the page because that row went away or was disabled.
      const { activeElement } = document;
      const isFocusFree =
        activeElement == null ||
        activeElement === document.body ||
        activeElement.closest('.showMoreActivities') != null;
      if (!isFocusFree) {
        onRowFocusDone?.();
        return;
      }
      if (scrolledToRowRef.current !== focusCommentId) {
        scrolledToRowRef.current = focusCommentId;
        rowVirtualizer.scrollToIndex(focusIndex, { align: 'start' });
      }
      const row = listRef.current?.querySelector<HTMLLIElement>(
        `ol > li[data-index="${focusIndex}"]`
      );
      if (row) {
        // Focusable by script only, and set on the element so a later render cannot remove it.
        row.tabIndex = -1;
        row.focus({ preventScroll: true });
        onRowFocusDone?.();
      }
    });

    const commentsList = rowVirtualizer.getVirtualItems().map((virtualRow) => {
      const { commentId, ...comment } = collapsibleComments[virtualRow.index];
      return (
        <EuiComment
          key={commentId}
          {...comment}
          data-index={virtualRow.index}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: '100%',
            // Row positions count from the top of the page content; the list starts scrollMargin lower.
            transform: `translateY(${virtualRow.start - scrollMargin}px)`,
          }}
        />
      );
    });

    return (
      <CommentRenderingProvider value={commentRenderingContext}>
        <div ref={listRef}>
          <EuiTimeline
            css={getCommentListCss(euiTheme)}
            data-test-subj="user-actions-list"
            gutterSize="l"
            style={{ height: `${rowVirtualizer.getTotalSize()}px`, position: 'relative' }}
          >
            {commentsList}
          </EuiTimeline>
        </div>
      </CommentRenderingProvider>
    );
  }
);

UserActionsList.displayName = 'UserActionsList';

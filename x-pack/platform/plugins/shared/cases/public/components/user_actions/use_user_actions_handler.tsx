/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { getScrollContainer, scrollTo } from '@kbn/core-chrome-layout';
import { useCaseViewParams } from '../../common/navigation';
import { useLensDraftComment } from '../markdown_editor/plugins/lens/use_lens_draft_comment';
import { useUpdateComment } from '../../containers/use_update_comment';
import type { AddCommentRefObject } from '../add_comment';
import type { UserActionMarkdownRefObject } from './markdown_form';
import type { UserActionBuilderArgs } from './types';
import type { RelatedRemovalOptions } from '../../client/attachment_framework/types';
import { NEW_COMMENT_ID } from './constants';
import { getScrollContainerTop, whenActivitySettles } from './helpers';
import { useDeleteComment } from '../../containers/use_delete_comment';
import { useRefreshCaseViewPage } from '../case_view/use_on_refresh_case_view_page';

export type UseUserActionsHandler = Pick<
  UserActionBuilderArgs,
  | 'loadingCommentIds'
  | 'selectedOutlineCommentId'
  | 'manageMarkdownEditIds'
  | 'handleOutlineComment'
  | 'handleDeleteComment'
> & {
  commentRefs: React.MutableRefObject<
    Record<string, AddCommentRefObject | UserActionMarkdownRefObject | null | undefined>
  >;
  handleManageMarkdownEditId: (id: string) => void;
  handleSaveComment: (props: { id: string; version: string }, content: string) => void;
  handleManageQuote: (quote: string) => void;
  handleUpdate: () => void;
  /** Set by a virtualized feed: scrolls an unmounted activity into range, true when it did. */
  scrollToActivityRef: React.MutableRefObject<((id: string) => boolean) | undefined>;
};

const isAddCommentRef = (
  ref: AddCommentRefObject | UserActionMarkdownRefObject | null | undefined
): ref is AddCommentRefObject => {
  const commentRef = ref as AddCommentRefObject;
  return commentRef?.addQuote != null;
};

const isSetCommentRef = (
  ref: AddCommentRefObject | UserActionMarkdownRefObject | null | undefined
): ref is AddCommentRefObject => {
  const commentRef = ref as UserActionMarkdownRefObject;
  return commentRef?.setComment != null;
};

export const useUserActionsHandler = (): UseUserActionsHandler => {
  const { detailName: caseId } = useCaseViewParams();
  const { clearDraftComment, draftComment, hasIncomingLensState, openLensModal } =
    useLensDraftComment();
  const handlerTimeoutId = useRef(0);
  const { mutate: patchComment } = useUpdateComment();
  const { mutate: deleteComment } = useDeleteComment();
  const [selectedOutlineCommentId, setSelectedOutlineCommentId] = useState('');
  const [loadingCommentIds, setLoadingCommentIds] = useState<string[]>([]);
  const [manageMarkdownEditIds, setManageMarkdownEditIds] = useState<string[]>([]);
  const refreshCaseViewPage = useRefreshCaseViewPage();
  const commentRefs = useRef<
    Record<string, AddCommentRefObject | UserActionMarkdownRefObject | undefined | null>
  >({});

  const handleManageMarkdownEditId = useCallback(
    (id: string) => {
      clearDraftComment();
      setManageMarkdownEditIds((prevManageMarkdownEditIds) =>
        !prevManageMarkdownEditIds.includes(id)
          ? prevManageMarkdownEditIds.concat(id)
          : prevManageMarkdownEditIds.filter((myId) => id !== myId)
      );
    },
    [clearDraftComment]
  );

  const removeCommentIdFromLoadingIds = (commentId: string) => {
    setLoadingCommentIds((ids) => ids.filter((loadingId) => loadingId !== commentId));
  };

  const addCommentIdToLoadingIds = (commentId: string) => {
    setLoadingCommentIds((ids) => [...ids, commentId]);
  };

  const handleSaveComment = useCallback(
    ({ id, version }: { id: string; version: string }, content: string) => {
      addCommentIdToLoadingIds(id);
      patchComment(
        {
          caseId,
          commentId: id,
          commentUpdate: content,
          version,
        },
        {
          onSuccess: () => {
            removeCommentIdFromLoadingIds(id);
          },
          onError: () => {
            removeCommentIdFromLoadingIds(id);
          },
        }
      );
    },
    [caseId, patchComment]
  );

  const handleDeleteComment = useCallback(
    (id: string, successToasterTitle: string, options?: RelatedRemovalOptions) => {
      deleteComment({
        caseId,
        commentId: id,
        successToasterTitle,
        includeRelated: options?.includeRelated,
      });
    },
    [caseId, deleteComment]
  );

  const outlineComment = useCallback(
    (id: string) => {
      const moveToTarget = document.getElementById(`${id}-permLink`);
      if (moveToTarget != null) {
        const yOffset = -120;
        // The case page scrolls inside the chrome's app container, not the window.
        const scrollContainer = getScrollContainer();
        const y =
          moveToTarget.getBoundingClientRect().top -
          getScrollContainerTop(scrollContainer) +
          scrollContainer.scrollTop +
          yOffset;
        scrollTo({ top: y, behavior: 'smooth' }, scrollContainer);

        if (id === 'add-comment') {
          moveToTarget.getElementsByTagName('textarea')[0].focus();
        }
      }

      window.clearTimeout(handlerTimeoutId.current);
      setSelectedOutlineCommentId(id);

      handlerTimeoutId.current = window.setTimeout(() => {
        setSelectedOutlineCommentId('');
        window.clearTimeout(handlerTimeoutId.current);
      }, 2400);
    },
    [handlerTimeoutId]
  );

  const scrollToActivityRef = useRef<((id: string) => boolean) | undefined>();

  const handleOutlineComment = useCallback(
    (id: string) => {
      // A virtualized feed may not have the row mounted: bring it into range, then outline it.
      if (document.getElementById(`${id}-permLink`) == null && scrollToActivityRef.current?.(id)) {
        whenActivitySettles(id, () => outlineComment(id));
        return;
      }
      outlineComment(id);
    },
    [outlineComment]
  );

  const handleManageQuote = useCallback(
    (quote: string) => {
      const ref = commentRefs?.current[NEW_COMMENT_ID];
      if (isAddCommentRef(ref)) {
        ref.addQuote(quote);
      }

      handleOutlineComment('add-comment');
    },
    [handleOutlineComment]
  );

  useEffect(() => {
    if (draftComment?.commentId && draftComment?.commentId !== 'description') {
      setManageMarkdownEditIds((prevManageMarkdownEditIds) => {
        if (
          NEW_COMMENT_ID !== draftComment?.commentId &&
          !prevManageMarkdownEditIds.includes(draftComment?.commentId)
        ) {
          return [draftComment?.commentId];
        }
        return prevManageMarkdownEditIds;
      });

      const ref = commentRefs?.current?.[draftComment.commentId];

      if (isSetCommentRef(ref) && ref.editor?.textarea) {
        ref.setComment(draftComment.comment);
        if (hasIncomingLensState) {
          openLensModal({ editorRef: ref.editor });
        } else {
          clearDraftComment();
        }
      }
    }
  }, [clearDraftComment, draftComment, hasIncomingLensState, openLensModal]);

  return {
    loadingCommentIds,
    selectedOutlineCommentId,
    manageMarkdownEditIds,
    commentRefs,
    handleManageMarkdownEditId,
    handleOutlineComment,
    handleSaveComment,
    handleDeleteComment,
    handleManageQuote,
    handleUpdate: refreshCaseViewPage,
    scrollToActivityRef,
  };
};

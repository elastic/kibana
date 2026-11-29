/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo, useRef } from 'react';

import { useCaseViewParams } from '../../../common/navigation';
import type { UserActivityComment } from '../types';
import { whenActivitySettles } from '../helpers';

interface UseHighlightLinkedCommentArgs {
  handleOutlineComment: (id: string) => void;
  comments: UserActivityComment[];
  hasNextPage: boolean;
  onShowAll?: (showAll: boolean) => void;
  /** Set when the feed is virtualized, so the linked row may not be mounted yet. */
  scrollToIndex?: (index: number) => void;
}

/**
 * Highlights the comment a deep-link URL points to, once. If it sits behind "N more activities",
 * the whole feed is loaded first; in a virtualized feed its row is scrolled into range first. The
 * outline (which scrolls to the row) waits until the row has stopped moving.
 */
export const useHighlightLinkedComment = ({
  handleOutlineComment,
  comments,
  hasNextPage,
  onShowAll,
  scrollToIndex,
}: UseHighlightLinkedCommentArgs) => {
  const { commentId } = useCaseViewParams();
  const hasHighlighted = useRef(false);
  const linkedIndex = useMemo(
    () =>
      commentId == null ? -1 : comments.findIndex(({ activityId }) => activityId === commentId),
    [comments, commentId]
  );

  useEffect(() => {
    if (commentId == null || hasHighlighted.current) {
      return;
    }

    if (linkedIndex < 0 && hasNextPage) {
      onShowAll?.(true);
      return;
    }

    hasHighlighted.current = true;

    if (linkedIndex < 0) {
      handleOutlineComment(commentId);
      return;
    }

    scrollToIndex?.(linkedIndex);
    // Not cancelled on re-render: pages still loading below must not stop the highlight.
    whenActivitySettles(commentId, () => handleOutlineComment(commentId));
  }, [commentId, linkedIndex, hasNextPage, onShowAll, scrollToIndex, handleOutlineComment]);
};

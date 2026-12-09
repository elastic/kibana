/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';

import { useCaseViewParams } from '../../../common/navigation';
import type { EuiCommentPropsWithActionId } from '../types';

interface UseHighlightLinkedCommentArgs {
  comments: EuiCommentPropsWithActionId[];
  hasHiddenActivities: boolean;
  handleOutlineComment: (id: string) => void;
  onShowAllActivities: () => void;
}

/**
 * Outlines the comment that a deep-link URL points to, once, when that comment is loaded.
 * A comment hidden behind "show more" is loaded first.
 */
export const useHighlightLinkedComment = ({
  comments,
  hasHiddenActivities,
  handleOutlineComment,
  onShowAllActivities,
}: UseHighlightLinkedCommentArgs) => {
  const { commentId } = useCaseViewParams();
  const [hasHighlighted, setHasHighlighted] = useState(false);
  const isLoaded = commentId != null && comments.some(({ linkId }) => linkId === commentId);

  useEffect(() => {
    if (commentId == null || hasHighlighted) {
      return;
    }

    if (isLoaded) {
      setHasHighlighted(true);
      handleOutlineComment(commentId);
    } else if (hasHiddenActivities) {
      onShowAllActivities();
    }
  }, [
    commentId,
    hasHighlighted,
    isLoaded,
    hasHiddenActivities,
    handleOutlineComment,
    onShowAllActivities,
  ]);
};

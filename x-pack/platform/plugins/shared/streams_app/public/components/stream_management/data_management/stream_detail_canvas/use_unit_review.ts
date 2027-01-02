/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { LeaveDiscardResult } from './state_management/saved_unit_changed';

interface UnitReviewOptions {
  saveUnit: () => boolean;
  isSaving: boolean;
  hasUnsavedChanges: boolean;
  discardBeforeLeaving: () => Promise<LeaveDiscardResult>;
}

interface UnitReview {
  isReviewOpen: boolean;
  reviewSaveStarted: boolean;
  openReview: () => void;
  closeReview: () => void;
  saveFromReview: () => boolean;
  reviewBeforeLeaving: () => Promise<boolean>;
  leaveDiscard: () => Promise<LeaveDiscardResult>;
}

/** The Save review, and the leave modal choices that go through it or discard instead. */
export const useUnitReview = ({
  saveUnit,
  isSaving,
  hasUnsavedChanges,
  discardBeforeLeaving,
}: UnitReviewOptions): UnitReview => {
  const [isReviewOpen, setIsReviewOpen] = useState(false);
  const [reviewSaveStarted, setReviewSaveStarted] = useState(false);
  // Settles the review that the leave modal opened, with whether the Map saved.
  const leaveReviewRef = useRef<(saved: boolean) => void>();
  const openReview = useCallback(() => setIsReviewOpen(true), []);
  const finishReview = useCallback((saved: boolean) => {
    setIsReviewOpen(false);
    setReviewSaveStarted(false);
    leaveReviewRef.current?.(saved);
    leaveReviewRef.current = undefined;
  }, []);
  const closeReview = useCallback(() => finishReview(false), [finishReview]);
  const reviewBeforeLeaving = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        // A second leave attempt replaces the first, which then stays on the map.
        leaveReviewRef.current?.(false);
        leaveReviewRef.current = resolve;
        setIsReviewOpen(true);
      }),
    []
  );
  useEffect(() => () => leaveReviewRef.current?.(false), []);
  const saveFromReview = useCallback(() => {
    const started = saveUnit();
    setReviewSaveStarted(started);
    return started;
  }, [saveUnit]);
  useEffect(() => {
    if (isReviewOpen && reviewSaveStarted && !isSaving && !hasUnsavedChanges) {
      finishReview(true);
    }
  }, [finishReview, hasUnsavedChanges, isReviewOpen, isSaving, reviewSaveStarted]);
  const leaveDiscard = useCallback(() => {
    // A Discard empties the changes too, which an open review would read as its Save landing.
    closeReview();
    return discardBeforeLeaving();
  }, [closeReview, discardBeforeLeaving]);

  return {
    isReviewOpen,
    reviewSaveStarted,
    openReview,
    closeReview,
    saveFromReview,
    reviewBeforeLeaving,
    leaveDiscard,
  };
};

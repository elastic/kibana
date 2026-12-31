/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Unit, UnitConflict, UnitPersistOptions } from '../../../../services/unit_repository';
import type { LeaveDiscardResult } from './state_management/saved_unit_changed';
import type { UnitReviewCheck } from './use_unit_review_check';

interface UnitReviewOptions {
  saveUnit: (options?: UnitPersistOptions) => boolean;
  isSaving: boolean;
  hasUnsavedChanges: boolean;
  savedUnit: Unit;
  saveConflict: UnitConflict | undefined;
  saveError: Error | undefined;
  discardBeforeLeaving: () => Promise<LeaveDiscardResult>;
}

interface UnitReview {
  isReviewOpen: boolean;
  reviewSaveStarted: boolean;
  reviewSaveError?: Error;
  refusedConflict?: UnitConflict;
  openReview: () => void;
  closeReview: () => void;
  saveFromReview: () => void;
  saveAnywayFromReview: (conflict: UnitConflict) => void;
  reviewBeforeLeaving: () => Promise<boolean>;
  leaveDiscard: () => Promise<LeaveDiscardResult>;
}

interface ReviewSave {
  savedUnit: Unit;
  startConflict?: UnitConflict;
  refusedConflict?: UnitConflict;
}

/** The Save review, and the leave modal choices that go through it or discard instead. */
export const useUnitReview = ({
  saveUnit,
  isSaving,
  hasUnsavedChanges,
  savedUnit,
  saveConflict,
  saveError,
  discardBeforeLeaving,
}: UnitReviewOptions): UnitReview => {
  const [isReviewOpen, setIsReviewOpen] = useState(false);
  const [reviewSaveStarted, setReviewSaveStarted] = useState(false);
  const [lastSave, setLastSave] = useState<ReviewSave>();
  // Settles the review that the leave modal opened, with whether the Map saved.
  const leaveReviewRef = useRef<(saved: boolean) => void>();
  // A successful save or reload invalidates refusals for the previous baseline.
  const currentSave = lastSave?.savedUnit === savedUnit ? lastSave : undefined;
  const isRefused =
    currentSave !== undefined &&
    saveConflict !== undefined &&
    saveConflict !== currentSave.startConflict;
  const refusedConflict = isRefused ? saveConflict : currentSave?.refusedConflict;
  const openReview = useCallback(() => setIsReviewOpen(true), []);
  const finishReview = useCallback((saved: boolean) => {
    setIsReviewOpen(false);
    setReviewSaveStarted(false);
    setLastSave(undefined);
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
  const startSave = useCallback(
    (options?: UnitPersistOptions) => {
      setLastSave({ savedUnit, startConflict: saveConflict, refusedConflict });
      setReviewSaveStarted(options === undefined ? saveUnit() : saveUnit(options));
    },
    [refusedConflict, saveConflict, saveUnit, savedUnit]
  );
  const saveFromReview = useCallback(() => startSave(), [startSave]);
  const saveAnywayFromReview = useCallback(
    ({ currentRevision }: UnitConflict) => startSave({ confirmedRevision: currentRevision }),
    [startSave]
  );
  useEffect(() => {
    if (isReviewOpen && reviewSaveStarted && !isSaving && !hasUnsavedChanges) {
      finishReview(true);
    }
  }, [finishReview, hasUnsavedChanges, isReviewOpen, isSaving, reviewSaveStarted]);
  const leaveDiscard = useCallback(() => {
    if (isSaving) {
      // Cancel navigation but keep the review open for the pending save result.
      leaveReviewRef.current?.(false);
      leaveReviewRef.current = undefined;
      return discardBeforeLeaving();
    }
    // A Discard empties the changes too, which an open review would read as its Save landing.
    closeReview();
    return discardBeforeLeaving();
  }, [closeReview, discardBeforeLeaving, isSaving]);

  return {
    isReviewOpen,
    reviewSaveStarted,
    reviewSaveError: reviewSaveStarted && !isRefused ? saveError : undefined,
    refusedConflict,
    openReview,
    closeReview,
    saveFromReview,
    saveAnywayFromReview,
    reviewBeforeLeaving,
    leaveDiscard,
  };
};

/** An empty finding confirms the revision. An absent finding leaves it unknown. */
export interface ReviewFinding {
  conflict?: UnitConflict;
}

/** A refused save supersedes its earlier validation result. */
export const getReviewFinding = (
  check: UnitReviewCheck,
  refusedConflict: UnitConflict | undefined
): ReviewFinding | undefined => {
  if (refusedConflict !== undefined) {
    return { conflict: refusedConflict };
  }
  switch (check.status) {
    case 'valid':
      return { conflict: check.conflict };
    case 'invalid':
      return check.requestRejected ? undefined : { conflict: check.conflict };
    default:
      return undefined;
  }
};

/** Fall back to the last observation only when validation yields no verdict. */
export const getReviewConflict = (
  check: UnitReviewCheck,
  {
    refusedConflict,
    savedUnitChange,
  }: Pick<UnitReview, 'refusedConflict'> & { savedUnitChange?: UnitConflict }
): UnitConflict | undefined => {
  const finding = getReviewFinding(check, refusedConflict);
  if (finding !== undefined) {
    return finding.conflict;
  }
  return check.status === 'running' ? undefined : savedUnitChange;
};

interface UnitReloadOptions {
  hasUnsavedChanges: boolean;
  isReloading: boolean;
  reloadUnit: () => boolean;
  closeReview: () => void;
}

interface UnitReload {
  isReloadConfirmOpen: boolean;
  requestReload: () => void;
  confirmReload: () => void;
  cancelReload: () => void;
}

export const useUnitReload = ({
  hasUnsavedChanges,
  isReloading,
  reloadUnit,
  closeReview,
}: UnitReloadOptions): UnitReload => {
  const [isReloadConfirmOpen, setIsReloadConfirmOpen] = useState(false);
  const [sawReload, setSawReload] = useState(false);
  const requestReload = useCallback(() => {
    if (hasUnsavedChanges) {
      closeReview();
      setIsReloadConfirmOpen(true);
      return;
    }
    if (reloadUnit()) {
      closeReview();
    }
  }, [closeReview, hasUnsavedChanges, reloadUnit]);
  const cancelReload = useCallback(() => {
    setIsReloadConfirmOpen(false);
    setSawReload(false);
  }, []);
  const confirmReload = useCallback(() => {
    if (!reloadUnit()) {
      cancelReload();
    }
  }, [cancelReload, reloadUnit]);
  useEffect(() => {
    if (!isReloadConfirmOpen) {
      return;
    }
    if (isReloading) {
      setSawReload(true);
    } else if (sawReload) {
      cancelReload();
    }
  }, [cancelReload, isReloadConfirmOpen, isReloading, sawReload]);

  return { isReloadConfirmOpen, requestReload, confirmReload, cancelReload };
};

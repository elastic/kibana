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
  /** The unit as last loaded or saved. Another object means another baseline. */
  savedUnit: Unit;
  saveConflict: UnitConflict | undefined;
  saveError: Error | undefined;
  discardBeforeLeaving: () => Promise<LeaveDiscardResult>;
}

interface UnitReview {
  isReviewOpen: boolean;
  reviewSaveStarted: boolean;
  /** Why the last Save from this review failed, unless the saved Map changed, which the review shows apart. */
  reviewSaveError?: Error;
  /** The newest saved Map change a Save from this review was refused with, kept through later failures. */
  refusedConflict?: UnitConflict;
  openReview: () => void;
  closeReview: () => void;
  saveFromReview: () => void;
  /** Saves over the saved Map only while it is still the one in `conflict`. */
  saveAnywayFromReview: (conflict: UnitConflict) => void;
  reviewBeforeLeaving: () => Promise<boolean>;
  leaveDiscard: () => Promise<LeaveDiscardResult>;
}

interface ReviewSave {
  /** The saved Map this Save started from, which its refusals are about. */
  savedUnit: Unit;
  /** The Map's conflict when this Save started, so only a newer one is this Save's refusal. */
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
  // A landed Save or a load stores another saved Map, which earlier refusals say nothing about.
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
      // The refused Discard leaves the Save running, so its review stays to show how it ends.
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

/** What a review learned of the saved Map. No `conflict` means it found the saved Map unchanged. */
export interface ReviewFinding {
  conflict?: UnitConflict;
}

/**
 * A refusal from this review comes first, then a verdict of the check. A check that failed, was
 * rejected, did not run or still runs gives none, so earlier findings stand.
 */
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

/**
 * The saved Map change the review asks to confirm. Without a finding it is the change the Map
 * holds, which the checks and earlier reviews kept up to date, except while the check still runs.
 */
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
  /** Loads the saved Map, after a confirmation when that drops unsaved changes. */
  requestReload: () => void;
  confirmReload: () => void;
  cancelReload: () => void;
}

/** The one Reload path of the Map, which keeps the draft until the saved Map has loaded. */
export const useUnitReload = ({
  hasUnsavedChanges,
  isReloading,
  reloadUnit,
  closeReview,
}: UnitReloadOptions): UnitReload => {
  const [isReloadConfirmOpen, setIsReloadConfirmOpen] = useState(false);
  const [sawReload, setSawReload] = useState(false);
  const requestReload = useCallback(() => {
    // A leave review settles as not saved, so the page stays. A refused reload keeps it open.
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
    // A refused reload leaves the draft as it is, so the confirmation has nothing to wait for.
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
      // A failed load keeps the draft and reports itself, so the confirmation closes either way.
      cancelReload();
    }
  }, [cancelReload, isReloadConfirmOpen, isReloading, sawReload]);

  return { isReloadConfirmOpen, requestReload, confirmReload, cancelReload };
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo, useState } from 'react';
import { EMPTY, Observable, exhaustMap, switchMap, timer } from 'rxjs';
import type { Unit, UnitConflict, UnitRepository } from '../../../../services/unit_repository';
import { pageVisible$ } from '../../../unit_stats/state_management/page_visibility';
import { SAVED_UNIT_POLL_INTERVAL_MS } from './canvas_constants';
import { getReviewConflict, getReviewFinding, type ReviewFinding } from './use_unit_review';
import type { UnitReviewCheck } from './use_unit_review_check';

type GetStoredUnitChange = UnitRepository['getStoredUnitChange'];

interface SavedUnitWatchOptions {
  getStoredUnitChange: GetStoredUnitChange;
  /** The unit as last loaded or saved. Another object means another baseline. */
  savedUnit: Unit;
  enabled: boolean;
  /** What a review learned for this baseline. It replaces what the checks found until a check answers. */
  reviewFinding?: ReviewFinding;
  intervalMs?: number;
}

interface SavedUnitObservation {
  getStoredUnitChange: GetStoredUnitChange;
  savedUnit: Unit;
  conflict: UnitConflict;
}

// Unsubscribing aborts the request. A failed check emits nothing, so the last result stays.
const checkStoredUnit = (
  getStoredUnitChange: GetStoredUnitChange
): Observable<UnitConflict | undefined> =>
  new Observable((subscriber) => {
    const controller = new AbortController();
    getStoredUnitChange(controller.signal).then(
      (conflict) => {
        subscriber.next(conflict);
        subscriber.complete();
      },
      () => subscriber.complete()
    );
    return () => controller.abort();
  });

const isSameObservation = (
  previous: SavedUnitObservation | undefined,
  next: SavedUnitObservation
): previous is SavedUnitObservation =>
  previous !== undefined &&
  previous.savedUnit === next.savedUnit &&
  previous.getStoredUnitChange === next.getStoredUnitChange &&
  previous.conflict.currentRevision === next.conflict.currentRevision;

/**
 * Checks the saved Map while the page is in view and reports when it is not the one this Map
 * holds. The newest answer of a check or a review stands through pauses and failed checks until
 * the baseline changes.
 */
export const useSavedUnitWatch = ({
  getStoredUnitChange,
  savedUnit,
  enabled,
  reviewFinding,
  intervalMs = SAVED_UNIT_POLL_INTERVAL_MS,
}: SavedUnitWatchOptions): UnitConflict | undefined => {
  const [observation, setObservation] = useState<SavedUnitObservation>();

  useEffect(() => {
    if (reviewFinding === undefined) {
      return;
    }
    const { conflict } = reviewFinding;
    setObservation((previous) => {
      if (conflict === undefined) {
        return undefined;
      }
      const found = { getStoredUnitChange, savedUnit, conflict };
      return isSameObservation(previous, found) ? previous : found;
    });
  }, [getStoredUnitChange, reviewFinding, savedUnit]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const subscription = pageVisible$
      .pipe(
        // The first value is the state on mount, which waits a full interval.
        switchMap((isVisible, index) =>
          isVisible
            ? timer(index === 0 ? intervalMs : 0, intervalMs).pipe(
                exhaustMap(() => checkStoredUnit(getStoredUnitChange))
              )
            : EMPTY
        )
      )
      .subscribe((conflict) =>
        setObservation((previous) => {
          if (conflict === undefined) {
            return undefined;
          }
          const observed = { getStoredUnitChange, savedUnit, conflict };
          return isSameObservation(previous, observed) ? previous : observed;
        })
      );
    return () => subscription.unsubscribe();
  }, [enabled, getStoredUnitChange, intervalMs, savedUnit]);

  return observation !== undefined &&
    observation.savedUnit === savedUnit &&
    observation.getStoredUnitChange === getStoredUnitChange
    ? observation.conflict
    : undefined;
};

interface SavedUnitWarningOptions {
  getStoredUnitChange: GetStoredUnitChange;
  savedUnit: Unit;
  canWatchSavedUnit: boolean;
  isReviewOpen: boolean;
  reviewCheck: UnitReviewCheck;
  refusedConflict?: UnitConflict;
  intervalMs?: number;
}

interface SavedUnitWarning {
  savedUnitChange?: UnitConflict;
  /** The change the review asks to confirm, see {@link getReviewConflict}. */
  reviewConflict?: UnitConflict;
}

/** The Map's checks of the saved Map, and the change its review falls back on when its check gives no verdict. */
export const useSavedUnitWarning = ({
  getStoredUnitChange,
  savedUnit,
  canWatchSavedUnit,
  isReviewOpen,
  reviewCheck,
  refusedConflict,
  intervalMs,
}: SavedUnitWarningOptions): SavedUnitWarning => {
  const reviewFinding = useMemo(
    () => getReviewFinding(reviewCheck, refusedConflict),
    [refusedConflict, reviewCheck]
  );
  // Paused while the review is open, so the change it falls back on cannot move under it.
  const savedUnitChange = useSavedUnitWatch({
    getStoredUnitChange,
    savedUnit,
    enabled: canWatchSavedUnit && !isReviewOpen,
    // What the review finds stays on the Map after Cancel, until the next check answers.
    reviewFinding: isReviewOpen ? reviewFinding : undefined,
    intervalMs,
  });
  return {
    savedUnitChange,
    reviewConflict: getReviewConflict(reviewCheck, { refusedConflict, savedUnitChange }),
  };
};

/**
 * Whether Reload of the saved Map waits: the Map is busy or out of its idle states (a reload or
 * resync runs), or a routing or processing flyout can hold edits that Reload would drop.
 */
export const isSavedUnitReloadBusy = ({
  isUnitBusy,
  canWatchSavedUnit,
  readOnly,
  hasRoutingOrProcessingFlyout,
}: {
  isUnitBusy: boolean;
  canWatchSavedUnit: boolean;
  readOnly: boolean;
  hasRoutingOrProcessingFlyout: boolean;
}): boolean => isUnitBusy || !canWatchSavedUnit || (!readOnly && hasRoutingOrProcessingFlyout);

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActorRefFrom, SnapshotFrom } from 'xstate';
import { i18n } from '@kbn/i18n';
import { SAVED_UNIT_CHANGED, type LeaveDiscardResult } from './saved_unit_changed';
import { hasUnitChanges, type canvasStateMachine } from './canvas_state_machine';
import { selectIsDiscardRunning } from './use_canvas_state';

export type CanvasService = ActorRefFrom<typeof canvasStateMachine>;
type UnitSettledOutcome = 'discarded' | 'changed' | 'failed';

type CanvasSnapshot = SnapshotFrom<typeof canvasStateMachine>;

const readOutcome = ({
  discardError,
  nextUnit,
  unit,
  savedUnitChangedOnDiscard,
}: CanvasSnapshot['context']): UnitSettledOutcome => {
  if (discardError || nextUnit !== unit) {
    return 'failed';
  }
  return savedUnitChangedOnDiscard ? 'changed' : 'discarded';
};

/**
 * A Discard counts once the Map shows the saved unit, also after a local one. It is `changed`
 * when the reload brought a unit other than the Map had, which may hold the user's changes.
 */
export const waitForUnitSettled = (service: CanvasService): Promise<UnitSettledOutcome> =>
  new Promise((resolve) => {
    const settle = (snapshot: CanvasSnapshot): boolean => {
      if (selectIsDiscardRunning(snapshot)) {
        return false;
      }
      resolve(readOutcome(snapshot.context));
      return true;
    };
    if (settle(service.getSnapshot())) {
      return;
    }
    const subscription = service.subscribe((snapshot) => {
      if (settle(snapshot)) {
        subscription.unsubscribe();
      }
    });
  });

type LeaveDiscardOutcome = UnitSettledOutcome | 'refused';

const isNothingToDiscard = (snapshot: CanvasSnapshot): boolean => {
  const isIdle =
    snapshot.matches({ ready: { unit: 'ready' } }) ||
    snapshot.matches({ ready: { unit: 'saveFailed' } });
  return isIdle && !hasUnitChanges(snapshot.context);
};

/** A Save or Discard that ended while the leave modal was open can leave nothing to discard. */
export const runLeaveDiscard = async (
  service: CanvasService,
  discardUnit: () => boolean
): Promise<LeaveDiscardOutcome> => {
  if (!discardUnit()) {
    return isNothingToDiscard(service.getSnapshot()) ? 'discarded' : 'refused';
  }
  return waitForUnitSettled(service);
};

const getDiscardRefusedError = (): Error =>
  new Error(
    i18n.translate('xpack.streams.canvas.leaveModal.discardRefused', {
      defaultMessage: 'The map is busy. Try again in a moment.',
    })
  );

/** Runs the leave modal's Discard and resolves what the modal shows next. */
export const discardBeforeLeaving = async (
  service: CanvasService,
  discardUnit: () => boolean
): Promise<LeaveDiscardResult> => {
  switch (await runLeaveDiscard(service, discardUnit)) {
    case 'discarded':
      return undefined;
    case 'changed':
      return SAVED_UNIT_CHANGED;
    case 'refused':
      return getDiscardRefusedError();
    case 'failed':
      return service.getSnapshot().context.discardError ?? getDiscardRefusedError();
  }
};

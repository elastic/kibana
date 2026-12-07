/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActorRefFrom, SnapshotFrom } from 'xstate';
import { hasUnitChanges, type canvasStateMachine } from './canvas_state_machine';
import { selectIsDiscardRunning } from './use_canvas_state';

export type CanvasService = ActorRefFrom<typeof canvasStateMachine>;
export type UnitSettledOutcome = 'discarded' | 'failed';

type CanvasSnapshot = SnapshotFrom<typeof canvasStateMachine>;

/** A Discard counts once the Map shows the saved unit with no new source left, also a local one. */
export const waitForUnitSettled = (service: CanvasService): Promise<UnitSettledOutcome> =>
  new Promise((resolve) => {
    const settle = (snapshot: CanvasSnapshot): boolean => {
      if (selectIsDiscardRunning(snapshot)) {
        return false;
      }
      const { context } = snapshot;
      // The reload after an unanswered Discard keeps the new sources it still finds.
      const isDiscarded =
        !context.discardError &&
        context.nextUnit === context.unit &&
        (context.newSourceIds ?? []).length === 0;
      resolve(isDiscarded ? 'discarded' : 'failed');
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

export type LeaveDiscardOutcome = 'discarded' | 'refused' | 'failed';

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
  return (await waitForUnitSettled(service)) === 'discarded' ? 'discarded' : 'failed';
};

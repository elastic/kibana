/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActorRefFrom, SnapshotFrom } from 'xstate';
import { diffUnits } from '../../../../../services/unit_changes';
import type { canvasStateMachine } from './canvas_state_machine';

export type CanvasService = ActorRefFrom<typeof canvasStateMachine>;
export type UnitSettledOutcome = 'saved' | 'discarded' | 'failed';

type CanvasSnapshot = SnapshotFrom<typeof canvasStateMachine>;

const isSaveRunning = (snapshot: CanvasSnapshot): boolean =>
  snapshot.matches({ ready: { unit: 'validating' } }) ||
  snapshot.matches({ ready: { unit: 'persisting' } });

const isDiscardRunning = (snapshot: CanvasSnapshot): boolean =>
  snapshot.matches({ ready: { unit: 'discarding' } }) ||
  (snapshot.matches({ ready: { unit: 'reloading' } }) &&
    snapshot.context.discardUnconfirmed === true);

/** A Discard counts once the Map shows the saved unit with no new source left, also a local one. */
export const waitForUnitSettled = (service: CanvasService): Promise<UnitSettledOutcome> =>
  new Promise((resolve) => {
    let running: 'saved' | 'discarded' | undefined;
    const settle = (snapshot: CanvasSnapshot): boolean => {
      if (isSaveRunning(snapshot)) {
        running = 'saved';
        return false;
      }
      if (isDiscardRunning(snapshot)) {
        running = 'discarded';
        return false;
      }
      const { context } = snapshot;
      if (snapshot.matches({ ready: { unit: 'saveFailed' } }) || context.discardError) {
        resolve('failed');
      } else if (running === 'saved') {
        resolve('saved');
      } else {
        // The reload after an unanswered Discard keeps the new sources it still finds.
        const isDiscarded =
          context.nextUnit === context.unit && (context.newSourceIds ?? []).length === 0;
        resolve(isDiscarded ? 'discarded' : 'failed');
      }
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
  const { unit, nextUnit, newSourceIds = [], routingSignalEdits } = snapshot.context;
  return isIdle && diffUnits(unit, nextUnit, { newSourceIds, routingSignalEdits }).length === 0;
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

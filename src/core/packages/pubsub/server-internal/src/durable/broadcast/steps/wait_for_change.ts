/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { retryAs } from '../../../delivery/retry';
import { assertNever } from '../../../delivery/step';
import type { BaseState } from '../../../delivery/transitions';
import type { ConsumerIO, WaitForChangeResult } from '../../io';
import { transitionTo, type Transition } from '../state';
import type { SuccessorsOf } from '../successors';
import { followCheckpoint } from './follow_checkpoint';

export const Name = 'WAIT_FOR_CHANGE' as const;

/**
 * A long poll answers after about 20 seconds when the checkpoint does not move. One that answers
 * at once, again and again, would otherwise poll in a tight loop.
 */
export const UNCHANGED_WAIT_MS = 1_000;

/** Every event up to `position` was handled; waits for the checkpoint to move. */
export interface State extends BaseState {
  readonly controlState: typeof Name;
  readonly position: number;
}

export const action = (state: State, io: ConsumerIO): Promise<WaitForChangeResult> =>
  io.waitForCheckpointChange(state.position);

export const transition = (
  state: State,
  result: WaitForChangeResult
): Transition<SuccessorsOf<typeof Name>> => {
  switch (result.type) {
    case 'changed':
      return followCheckpoint(state, state.position, result.checkpoint);
    case 'unchanged':
      return transitionTo(state, Name, { position: state.position }, { wait: UNCHANGED_WAIT_MS });
    case 'retryable_failure':
      // Resync before polling again, instead of polling on a checkpoint that may be stale.
      return retryAs(
        state,
        transitionTo(state, 'READ_CHECKPOINT', { position: state.position }),
        `Failed to wait for the global checkpoint: ${result.message}.`
      );
    default:
      return assertNever(result);
  }
};

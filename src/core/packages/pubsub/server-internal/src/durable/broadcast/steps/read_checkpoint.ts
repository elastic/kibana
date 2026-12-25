/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { keepRetryCount, retryAs } from '../../../delivery/retry';
import { assertNever } from '../../../delivery/step';
import type { BaseState } from '../../../delivery/transitions';
import type { ConsumerIO, ReadCheckpointResult } from '../../io';
import { transitionTo, type Transition } from '../state';
import type { SuccessorsOf } from '../successors';
import { followCheckpoint } from './follow_checkpoint';

export const Name = 'READ_CHECKPOINT' as const;

/** Reads the current checkpoint again, to resync after a failure. */
export interface State extends BaseState {
  readonly controlState: typeof Name;
  readonly position: number;
}

export const action = (_state: State, io: ConsumerIO): Promise<ReadCheckpointResult> =>
  io.readCheckpoint();

export const transition = (
  state: State,
  result: ReadCheckpointResult
): Transition<SuccessorsOf<typeof Name>> => {
  switch (result.type) {
    case 'checkpoint':
      // The failures that led here were not the checkpoint's: keep backing off if they repeat.
      return keepRetryCount(state, followCheckpoint(state, state.position, result.checkpoint));
    case 'retryable_failure':
      return retryAs(
        state,
        transitionTo(state, Name, { position: state.position }),
        `Failed to read the global checkpoint: ${result.message}.`
      );
    default:
      return assertNever(result);
  }
};

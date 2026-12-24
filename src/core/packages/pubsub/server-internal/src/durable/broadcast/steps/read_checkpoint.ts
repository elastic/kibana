/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { logEvent } from '../../../delivery/events';
import { keepRetryCount, retryAs } from '../../../delivery/retry';
import { assertNever, type StepDefinition } from '../../../delivery/step';
import type { BaseState } from '../../../delivery/transitions';
import type { ConsumerIO, ReadCheckpointResult } from '../../io';
import { transitionTo, type Transition } from '../state';
import type { SuccessorsOf } from '../successors';
import { followCheckpoint } from './follow_checkpoint';

export const Name = 'READ_CHECKPOINT' as const;

/** Reads the current checkpoint: to start the drain, and to resync after a failure. */
export interface State extends BaseState {
  readonly controlState: typeof Name;
  /** `null` until the drain started; every consumer of the node starts at the same checkpoint. */
  readonly position: number | null;
}

export const step = (
  state: State,
  io: ConsumerIO
): StepDefinition<Transition<SuccessorsOf<typeof Name>>, ReadCheckpointResult> => ({
  action: () => (state.position === null ? io.readStartCheckpoint() : io.readCheckpoint()),
  transition: (result) => {
    switch (result.type) {
      case 'checkpoint': {
        const { checkpoint } = result;
        if (state.position === null) {
          return transitionTo(
            state,
            'WAIT_FOR_CHANGE',
            { position: checkpoint },
            { event: logEvent('debug', `Started at global checkpoint ${checkpoint}.`) }
          );
        }
        // The failures that led here were not the checkpoint's: keep backing off if they repeat.
        return keepRetryCount(state, followCheckpoint(state, state.position, checkpoint));
      }
      case 'retryable_failure':
        return retryAs(
          state,
          transitionTo(state, Name, { position: state.position }),
          `Failed to read the global checkpoint: ${result.message}.`
        );
      default:
        return assertNever(result);
    }
  },
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { retryAs } from '../../../delivery/retry';
import { assertNever, type StepDefinition } from '../../../delivery/step';
import type { BaseState } from '../../../delivery/transitions';
import type { ConsumerIO, ReadEventsResult } from '../../io';
import { transitionTo, type Transition } from '../state';
import type { SuccessorsOf } from '../successors';

export const Name = 'READ_EVENTS' as const;

/** Reads the next page of the topic's events after `position`, up to a seen checkpoint. */
export interface State extends BaseState {
  readonly controlState: typeof Name;
  readonly position: number;
  /** Above `position`. */
  readonly upTo: number;
}

export const step = (
  state: State,
  io: ConsumerIO
): StepDefinition<Transition<SuccessorsOf<typeof Name>>, ReadEventsResult> => ({
  action: () => io.readEvents({ topic: state.topic, after: state.position, upTo: state.upTo }),
  transition: (result) => {
    switch (result.type) {
      case 'events': {
        const { events, nextAfter } = result;
        if (events.length > 0) {
          return transitionTo(state, 'HANDLE_EVENT', { upTo: state.upTo, events, nextAfter });
        }
        // Only a partial page is empty, so it reached `upTo`.
        return transitionTo(state, 'WAIT_FOR_CHANGE', { position: nextAfter });
      }
      case 'retryable_failure':
        // `upTo` may never become readable (a restored or recreated index): read it again.
        return retryAs(
          state,
          transitionTo(state, 'READ_CHECKPOINT', { position: state.position }),
          `Failed to read events after ${state.position} up to ${state.upTo}: ${result.message}.`
        );
      default:
        return assertNever(result);
    }
  },
});

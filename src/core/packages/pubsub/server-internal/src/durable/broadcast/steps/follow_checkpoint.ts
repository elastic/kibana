/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { logEvent } from '../../../delivery/events';
import type { BaseState } from '../../../delivery/transitions';
import { transitionTo, type Transition } from '../state';

/**
 * Reads up to a higher checkpoint, or waits on an equal one. A lower checkpoint means the index
 * was restored or recreated: the consumer follows it down, and may see again positions it
 * already handled.
 */
export const followCheckpoint = (
  state: BaseState,
  position: number,
  checkpoint: number
): Transition<'READ_EVENTS' | 'WAIT_FOR_CHANGE'> => {
  if (checkpoint > position) {
    return transitionTo(state, 'READ_EVENTS', { position, upTo: checkpoint });
  }
  if (checkpoint < position) {
    return transitionTo(
      state,
      'WAIT_FOR_CHANGE',
      { position: checkpoint },
      {
        event: logEvent(
          'warn',
          `Global checkpoint went back from ${position} to ${checkpoint}; continuing from ${checkpoint}.`
        ),
      }
    );
  }
  return transitionTo(state, 'WAIT_FOR_CHANGE', { position });
};

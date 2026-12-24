/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { StateActionMachine } from '@kbn/core-base-server-internal';
import type { DeliveryEvent } from '../../delivery/events';
import type { DeliveryPolicy } from '../../delivery/policy';
import { retryAs } from '../../delivery/retry';
import { assertNever, bindTransition, type BoundTransition } from '../../delivery/step';
import type { BaseState } from '../../delivery/transitions';
import type { ConsumerIO } from '../io';
import { createInitialState, transitionTo, type State, type Transition } from './state';
import * as HandleEvent from './steps/handle_event';
import * as ReadCheckpoint from './steps/read_checkpoint';
import * as ReadEvents from './steps/read_events';
import * as WaitForChange from './steps/wait_for_change';
import { RECOVERY_TARGET } from './successors';

export type BroadcastMachine = StateActionMachine<
  State,
  BoundTransition<Transition>,
  DeliveryEvent
>;

/** About a minute of retries (1 + 2 + 4 + 8 + 16 + 32 seconds) before a failing event is skipped. */
export const BROADCAST_POLICY: DeliveryPolicy = { maxHandlerRetries: 6 };

export interface BroadcastMachineParams extends Pick<BaseState, 'topic' | 'consumer'> {
  readonly io: ConsumerIO;
  readonly policy?: DeliveryPolicy;
}

/** Delivers the topic's events to one consumer, forever: the machine has no final state. */
export const createBroadcastMachine = ({
  io,
  topic,
  consumer,
  policy = BROADCAST_POLICY,
}: BroadcastMachineParams): BroadcastMachine => ({
  initialState: createInitialState({ topic, consumer }),
  next: (state) => () => act(state, io, policy),
  model: (state, result) => (result.ok ? result.value() : recover(state, result.error)),
});

const act = (
  state: State,
  io: ConsumerIO,
  policy: DeliveryPolicy
): Promise<BoundTransition<Transition>> => {
  switch (state.controlState) {
    case ReadCheckpoint.Name:
      return bindTransition(ReadCheckpoint.step(state, io));
    case WaitForChange.Name:
      return bindTransition(WaitForChange.step(state, io));
    case ReadEvents.Name:
      return bindTransition(ReadEvents.step(state, io));
    case HandleEvent.Name:
      return bindTransition(HandleEvent.step(state, io, policy));
    default:
      return assertNever(state);
  }
};

/**
 * An action threw: a bug. The consumer backs off and reads again from where it was, so it stalls
 * on the cause instead of skipping events or dying.
 */
const recover = (state: State, error: Error): Transition<typeof RECOVERY_TARGET> =>
  retryAs(
    state,
    transitionTo(state, RECOVERY_TARGET, { position: positionOf(state) }),
    `Unexpected error in ${state.controlState}: ${error.message}.`,
    'error'
  );

/** The last position the consumer is known to be done with. */
const positionOf = (state: State): number | null => {
  switch (state.controlState) {
    case ReadCheckpoint.Name:
    case WaitForChange.Name:
    case ReadEvents.Name:
      return state.position;
    case HandleEvent.Name:
      return state.events[0].seqNo - 1;
    default:
      return assertNever(state);
  }
};

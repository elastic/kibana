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
import { assertNever } from '../../delivery/step';
import type { DeliverDocumentResult } from '../deliver_document';
import type {
  ConsumerIO,
  ReadCheckpointResult,
  ReadEventsResult,
  WaitForChangeResult,
} from '../io';
import {
  createInitialState,
  transitionTo,
  type InitialStateParams,
  type State,
  type Transition,
} from './state';
import * as HandleEvent from './steps/handle_event';
import * as ReadCheckpoint from './steps/read_checkpoint';
import * as ReadEvents from './steps/read_events';
import * as WaitForChange from './steps/wait_for_change';
import { RECOVERY_TARGET } from './successors';

/**
 * What a state's action returned, tagged with that state, so a step can be replayed from its
 * state and outcome alone.
 */
export type Outcome =
  | { readonly controlState: typeof ReadCheckpoint.Name; readonly result: ReadCheckpointResult }
  | { readonly controlState: typeof WaitForChange.Name; readonly result: WaitForChangeResult }
  | { readonly controlState: typeof ReadEvents.Name; readonly result: ReadEventsResult }
  | { readonly controlState: typeof HandleEvent.Name; readonly result: DeliverDocumentResult };

export type BroadcastMachine = StateActionMachine<State, Outcome, DeliveryEvent>;

/** About a minute of retries (1 + 2 + 4 + 8 + 16 + 32 seconds) before a failing event is skipped. */
export const BROADCAST_POLICY: DeliveryPolicy = { maxHandlerRetries: 6 };

export interface BroadcastMachineParams extends InitialStateParams {
  readonly io: ConsumerIO;
  readonly policy?: DeliveryPolicy;
  /** The last state of a previous run that crashed: the machine resumes where it stopped. */
  readonly lastState?: State;
}

/** Delivers the topic's events to one consumer, forever: the machine has no final state. */
export const createBroadcastMachine = ({
  io,
  topic,
  consumer,
  from,
  policy = BROADCAST_POLICY,
  lastState,
}: BroadcastMachineParams): BroadcastMachine => ({
  initialState:
    lastState === undefined
      ? createInitialState({ topic, consumer, from })
      : resumeFrom(lastState).state,
  next: (state) => () => act(state, io),
  model: (state, result) =>
    result.ok ? transition(state, result.value, policy) : recover(state, result.error),
});

const act = async (state: State, io: ConsumerIO): Promise<Outcome> => {
  switch (state.controlState) {
    case ReadCheckpoint.Name:
      return { controlState: state.controlState, result: await ReadCheckpoint.action(state, io) };
    case WaitForChange.Name:
      return { controlState: state.controlState, result: await WaitForChange.action(state, io) };
    case ReadEvents.Name:
      return { controlState: state.controlState, result: await ReadEvents.action(state, io) };
    case HandleEvent.Name:
      return { controlState: state.controlState, result: await HandleEvent.action(state, io) };
    default:
      return assertNever(state);
  }
};

/** The step `outcome` leads to from `state`. An outcome of another state is a bug, and throws. */
export const transition = (state: State, outcome: Outcome, policy: DeliveryPolicy): Transition => {
  switch (state.controlState) {
    case ReadCheckpoint.Name:
      return outcome.controlState === ReadCheckpoint.Name
        ? ReadCheckpoint.transition(state, outcome.result)
        : mismatch(state, outcome);
    case WaitForChange.Name:
      return outcome.controlState === WaitForChange.Name
        ? WaitForChange.transition(state, outcome.result)
        : mismatch(state, outcome);
    case ReadEvents.Name:
      return outcome.controlState === ReadEvents.Name
        ? ReadEvents.transition(state, outcome.result)
        : mismatch(state, outcome);
    case HandleEvent.Name:
      return outcome.controlState === HandleEvent.Name
        ? HandleEvent.transition(state, outcome.result, policy)
        : mismatch(state, outcome);
    default:
      return assertNever(state);
  }
};

const mismatch = (state: State, outcome: Outcome): never => {
  throw new Error(
    `An outcome of ${outcome.controlState} cannot move the consumer on from ${state.controlState}.`
  );
};

/**
 * Reads the checkpoint again at the last position the consumer is done with: where it goes after
 * a thrown action, and where a restarted run starts. An event in flight is delivered again.
 */
const resumeFrom = (state: State): Transition<typeof RECOVERY_TARGET> =>
  transitionTo(state, RECOVERY_TARGET, { position: positionOf(state) });

/**
 * An action threw: a bug. The consumer backs off and reads again from where it was, so it stalls
 * on the cause instead of skipping events or dying.
 */
const recover = (state: State, error: Error): Transition<typeof RECOVERY_TARGET> =>
  retryAs(
    state,
    resumeFrom(state),
    `Unexpected error in ${state.controlState}: ${error.message}.`,
    'error'
  );

/** The last position the consumer is known to be done with. */
const positionOf = (state: State): number => {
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

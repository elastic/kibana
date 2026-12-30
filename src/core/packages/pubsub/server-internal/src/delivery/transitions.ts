/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Step } from '@kbn/core-base-server-internal';
import { TRANSITIONED, type DeliveryEvent } from './events';

/** Fields of every state of every delivery machine. */
export interface BaseState {
  readonly topic: string;
  /** The scoped consumer name, `${pluginId}.${consumer}`. */
  readonly consumer: string;
  /** Consecutive failures; reset by a transition that is not a retry. */
  readonly retryCount: number;
}

/** A state of a delivery machine: a union member tagged by its control state. */
export interface MachineState extends BaseState {
  readonly controlState: string;
}

export type StateOf<
  TState extends MachineState,
  TControlState extends TState['controlState'],
> = Extract<TState, { readonly controlState: TControlState }>;

/** The target's own fields; the topic and the consumer are carried over. */
export type StateFields<
  TState extends MachineState,
  TControlState extends TState['controlState'],
> = Omit<StateOf<TState, TControlState>, 'controlState' | keyof BaseState>;

/** The next state, what happened, and how long to wait before its action. */
export type TransitionOf<
  TState extends MachineState,
  TControlState extends TState['controlState'] = TState['controlState'],
> = Step<StateOf<TState, TControlState>, DeliveryEvent>;

/** Binds `transitionTo` to one machine's state union. */
export const transitionsFor = <TState extends MachineState>() => ({
  /**
   * Moves to `controlState`, keeping only the topic and the consumer of `from`, so a state never
   * carries another state's data (like a page of events) around.
   */
  transitionTo: <TControlState extends TState['controlState']>(
    { topic, consumer }: BaseState,
    controlState: TControlState,
    fields: StateFields<TState, TControlState>,
    {
      event = TRANSITIONED,
      wait = 0,
    }: { readonly event?: DeliveryEvent; readonly wait?: number } = {}
  ): TransitionOf<TState, TControlState> => ({
    state: { topic, consumer, retryCount: 0, controlState, ...fields } as StateOf<
      TState,
      TControlState
    >,
    event,
    wait,
  }),
});

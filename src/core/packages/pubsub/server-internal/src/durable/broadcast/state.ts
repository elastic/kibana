/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { transitionsFor, type BaseState, type TransitionOf } from '../../delivery/transitions';
import type * as HandleEvent from './steps/handle_event';
import type * as ReadCheckpoint from './steps/read_checkpoint';
import type * as ReadEvents from './steps/read_events';
import type * as WaitForChange from './steps/wait_for_change';

export type State =
  | ReadCheckpoint.State
  | WaitForChange.State
  | ReadEvents.State
  | HandleEvent.State;

export type ControlState = State['controlState'];

export type Transition<TControlState extends ControlState = ControlState> = TransitionOf<
  State,
  TControlState
>;

export const { transitionTo } = transitionsFor<State>();

export const createInitialState = ({
  topic,
  consumer,
}: Pick<BaseState, 'topic' | 'consumer'>): ReadCheckpoint.State => ({
  controlState: 'READ_CHECKPOINT',
  topic,
  consumer,
  position: null,
  retryCount: 0,
});

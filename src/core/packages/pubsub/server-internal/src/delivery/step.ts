/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * What a state does: one IO operation, and a pure transition on its result. A machine types
 * `TTransition` with the states its `SUCCESSORS` row lists.
 */
export interface StepDefinition<TTransition, TResult> {
  readonly action: () => Promise<TResult>;
  readonly transition: (result: TResult) => TTransition;
}

/** A transition already bound to the result of its action. */
export type BoundTransition<TTransition> = () => TTransition;

/**
 * Runs the action and binds its result to the transition, so the driver's single result type
 * stays tied to the state that produced it, without a cast.
 */
export const bindTransition = async <TTransition, TResult>({
  action,
  transition,
}: StepDefinition<TTransition, TResult>): Promise<BoundTransition<TTransition>> => {
  const result = await action();
  return () => transition(result);
};

export const assertNever = (value: never): never => {
  throw new Error(`Unexpected value: ${JSON.stringify(value)}`);
};

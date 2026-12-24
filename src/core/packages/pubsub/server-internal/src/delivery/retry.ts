/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Step } from '@kbn/core-base-server-internal';
import { logEvent, type DeliveryEvent, type LogLevel } from './events';
import type { BaseState } from './transitions';

const INITIAL_RETRY_DELAY_MS = 1_000;
const MAX_RETRY_DELAY_MS = 32_000;

/** 1, 2, 4… seconds, capped at 32. The loop's clock adds the jitter. */
export const retryDelayFor = (retryCount: number): number =>
  Math.min(INITIAL_RETRY_DELAY_MS * 2 ** (retryCount - 1), MAX_RETRY_DELAY_MS);

/**
 * One more failure: `to` runs after a growing delay. `to` goes back to the failed state for a plain
 * retry, or to the state that recovers from the failure.
 */
export const retryAs = <TState extends BaseState>(
  from: BaseState,
  to: Step<TState, DeliveryEvent>,
  message: string,
  level: LogLevel = 'warn'
): Step<TState, DeliveryEvent> => {
  const retryCount = from.retryCount + 1;
  const wait = retryDelayFor(retryCount);
  return {
    state: { ...to.state, retryCount },
    event: logEvent(level, `${message} Attempt ${retryCount}, next in ${wait / 1000}s.`),
    wait,
  };
};

/** Keeps the failure count of `from`, so a recovery that alternates with failures still backs off. */
export const keepRetryCount = <TState extends BaseState>(
  from: BaseState,
  to: Step<TState, DeliveryEvent>
): Step<TState, DeliveryEvent> => ({ ...to, state: { ...to.state, retryCount: from.retryCount } });

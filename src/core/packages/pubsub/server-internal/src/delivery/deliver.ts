/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PubSubEvent } from '@kbn/core-pubsub-server';
import { runWithoutRequestContext } from '../run_without_request_context';

export type DeliverResult =
  | { readonly type: 'handled' }
  | { readonly type: 'handler_failed'; readonly message: string };

/** Runs the consumer's handler on one event, outside of any request context. */
export type Deliver = (event: PubSubEvent<unknown>) => Promise<DeliverResult>;

export type EventHandler = (event: PubSubEvent<unknown>) => void | Promise<void>;

/** A handler still running after this long is reported; the consumer keeps waiting for it. */
export const HANDLER_TIMEOUT_MS = 10_000;

export interface DeliverParams {
  readonly handler: EventHandler;
  /** Resolves once every plugin started; no handler runs before. Rejects when Kibana stops. */
  readonly ready: Promise<void>;
  /** Called once per handler call that outlives the timeout. */
  readonly onHandlerTimeout: (event: PubSubEvent<unknown>, timeoutMs: number) => void;
  readonly handlerTimeoutMs?: number;
}

/** Hands one event to the consumer's handler, wherever the event came from. */
export const createDeliver =
  ({
    handler,
    ready,
    onHandlerTimeout,
    handlerTimeoutMs = HANDLER_TIMEOUT_MS,
  }: DeliverParams): Deliver =>
  async (event) => {
    await ready;
    // A handler cannot be stopped: waiting for it keeps the consumer's events in order.
    const timeout = setTimeout(() => onHandlerTimeout(event, handlerTimeoutMs), handlerTimeoutMs);
    timeout.unref();
    try {
      await runWithoutRequestContext(() => handler(event));
      return { type: 'handled' };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown failure';
      return { type: 'handler_failed', message };
    } finally {
      clearTimeout(timeout);
    }
  };

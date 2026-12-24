/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PubSubEvent } from '@kbn/core-pubsub-server';
import type { ReadDocument, StoredEvent } from '../durable/event_reader';
import { runWithoutRequestContext } from '../run_without_request_context';

export type DeliverResult =
  | { readonly type: 'handled' }
  | { readonly type: 'handler_failed'; readonly message: string }
  /** The stored document or its data does not parse: no retry can deliver it. */
  | { readonly type: 'invalid_event'; readonly message: string }
  /** Written by a newer Kibana: this node can deliver it once it is upgraded. */
  | { readonly type: 'newer_version'; readonly schemaVersion: number };

/** Runs the consumer's handler on one event, outside of any request context. */
export type Deliver = (document: ReadDocument) => Promise<DeliverResult>;

export type EventHandler = (event: PubSubEvent<unknown>) => void | Promise<void>;

/** A handler still running after this long is reported; the consumer keeps waiting for it. */
export const HANDLER_TIMEOUT_MS = 10_000;

export interface DeliverParams {
  readonly handler: EventHandler;
  /** Resolves once every plugin started; no handler runs before. Rejects when Kibana stops. */
  readonly ready: Promise<void>;
  /** Called once per handler call that outlives the timeout. */
  readonly onHandlerTimeout: (event: StoredEvent, timeoutMs: number) => void;
  readonly handlerTimeoutMs?: number;
}

/** Hands one document to the consumer's handler, whichever machine read it. */
export const createDeliver =
  ({
    handler,
    ready,
    onHandlerTimeout,
    handlerTimeoutMs = HANDLER_TIMEOUT_MS,
  }: DeliverParams): Deliver =>
  async (document) => {
    await ready;
    switch (document.type) {
      case 'unreadable':
        return { type: 'invalid_event', message: document.reason };
      case 'newer_version':
        return { type: 'newer_version', schemaVersion: document.schemaVersion };
    }
    const parsed = parseEvent(document);
    if (parsed.type === 'invalid_event') {
      return parsed;
    }
    // A handler cannot be stopped: waiting for it keeps the consumer's events in order.
    const timeout = setTimeout(
      () => onHandlerTimeout(document, handlerTimeoutMs),
      handlerTimeoutMs
    );
    timeout.unref();
    try {
      await runWithoutRequestContext(() => handler(parsed.event));
      return { type: 'handled' };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown failure';
      return { type: 'handler_failed', message };
    } finally {
      clearTimeout(timeout);
    }
  };

const parseEvent = ({
  id,
  topic,
  publisher,
  acceptedAt,
  serializedData,
}: StoredEvent):
  | { readonly type: 'parsed'; readonly event: PubSubEvent<unknown> }
  | Extract<DeliverResult, { type: 'invalid_event' }> => {
  try {
    const data = JSON.parse(serializedData);
    return { type: 'parsed', event: Object.freeze({ id, topic, publisher, acceptedAt, data }) };
  } catch (error) {
    return { type: 'invalid_event', message: `its data does not parse (${error.message})` };
  }
};

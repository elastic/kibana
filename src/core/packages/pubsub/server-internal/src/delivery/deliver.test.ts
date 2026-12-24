/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PubSubEvent } from '@kbn/core-pubsub-server';
import type { StoredEvent } from '../durable/event_reader';
import { createDeliver, type DeliverParams, type EventHandler } from './deliver';

describe('createDeliver', () => {
  const deliverTo = (
    handler: EventHandler,
    overrides: Partial<Omit<DeliverParams, 'handler'>> = {}
  ) =>
    createDeliver({
      handler,
      ready: Promise.resolve(),
      onHandlerTimeout: () => {},
      ...overrides,
    });

  const storedEvent: StoredEvent = {
    type: 'event',
    seqNo: 3,
    id: 'order-1',
    topic: 'orders',
    publisher: 'ordersPlugin',
    acceptedAt: '2026-12-01T00:00:00.000Z',
    serializedData: '{"total":10}',
  };

  it('hands the handler the parsed event', async () => {
    const received: Array<PubSubEvent<unknown>> = [];
    const deliver = deliverTo((event) => {
      received.push(event);
    });

    await expect(deliver(storedEvent)).resolves.toEqual({ type: 'handled' });
    expect(received).toEqual([
      {
        id: 'order-1',
        topic: 'orders',
        publisher: 'ordersPlugin',
        acceptedAt: '2026-12-01T00:00:00.000Z',
        data: { total: 10 },
      },
    ]);
    expect(Object.isFrozen(received[0])).toBe(true);
  });

  it('reports a failing handler instead of throwing', async () => {
    const deliver = deliverTo(async () => {
      throw new Error('busy');
    });

    await expect(deliver(storedEvent)).resolves.toEqual({
      type: 'handler_failed',
      message: 'busy',
    });
  });

  it('reports data that does not parse, without calling the handler', async () => {
    const handler = jest.fn();
    const deliver = deliverTo(handler);

    await expect(deliver({ ...storedEvent, serializedData: '{"total":' })).resolves.toEqual({
      type: 'invalid_event',
      message: expect.stringContaining('its data does not parse'),
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it('reports a document it cannot read, without calling the handler', async () => {
    const handler = jest.fn();
    const deliver = deliverTo(handler);

    await expect(
      deliver({ type: 'unreadable', seqNo: 3, documentId: 'doc-3', reason: 'it has no source' })
    ).resolves.toEqual({ type: 'invalid_event', message: 'it has no source' });
    expect(handler).not.toHaveBeenCalled();
  });

  it('reports a document from a newer version, without calling the handler', async () => {
    const handler = jest.fn();
    const deliver = deliverTo(handler);

    await expect(
      deliver({ type: 'newer_version', seqNo: 3, documentId: 'doc-3', schemaVersion: 2 })
    ).resolves.toEqual({ type: 'newer_version', schemaVersion: 2 });
    expect(handler).not.toHaveBeenCalled();
  });

  it('runs no handler before delivery is ready', async () => {
    const handler = jest.fn();
    const ready = Promise.withResolvers<void>();
    const deliver = deliverTo(handler, { ready: ready.promise });

    const delivered = deliver(storedEvent);
    await new Promise((resolve) => setImmediate(resolve));
    expect(handler).not.toHaveBeenCalled();

    ready.resolve();
    await expect(delivered).resolves.toEqual({ type: 'handled' });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('reports a handler that outlives the timeout once, and still waits for it', async () => {
    const handlerDone = Promise.withResolvers<void>();
    const onHandlerTimeout = jest.fn();
    const deliver = deliverTo(() => handlerDone.promise, { onHandlerTimeout, handlerTimeoutMs: 5 });

    const delivered = deliver(storedEvent);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(onHandlerTimeout).toHaveBeenCalledTimes(1);
    expect(onHandlerTimeout).toHaveBeenCalledWith(storedEvent, 5);

    handlerDone.resolve();
    await expect(delivered).resolves.toEqual({ type: 'handled' });
  });

  it('reports nothing for a handler that finishes in time', async () => {
    const onHandlerTimeout = jest.fn();
    const deliver = deliverTo(() => {}, { onHandlerTimeout, handlerTimeoutMs: 5 });

    await deliver(storedEvent);
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(onHandlerTimeout).not.toHaveBeenCalled();
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PubSubEvent } from '@kbn/core-pubsub-server';
import type { Deliver } from '../delivery/deliver';
import { createDeliverDocument } from './deliver_document';
import type { StoredEvent } from './event_reader';

describe('createDeliverDocument', () => {
  const storedEvent: StoredEvent = {
    type: 'event',
    seqNo: 3,
    id: 'order-1',
    topic: 'orders',
    publisher: 'ordersPlugin',
    acceptedAt: '2026-12-01T00:00:00.000Z',
    serializedData: '{"total":10}',
  };

  const recording = () => {
    const received: Array<PubSubEvent<unknown>> = [];
    const deliver: Deliver = async (event) => {
      received.push(event);
      return { type: 'handled' };
    };
    return { received, deliverDocument: createDeliverDocument(deliver) };
  };

  it('delivers the parsed event of a stored document', async () => {
    const { received, deliverDocument } = recording();

    await expect(deliverDocument(storedEvent)).resolves.toEqual({ type: 'handled' });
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

  it('gives each delivery its own copy of the data', async () => {
    const { received, deliverDocument } = recording();

    await deliverDocument(storedEvent);
    await deliverDocument(storedEvent);

    expect(received[0].data).toEqual(received[1].data);
    expect(received[0].data).not.toBe(received[1].data);
  });

  it('returns what the handler delivery returned', async () => {
    const deliverDocument = createDeliverDocument(async () => ({
      type: 'handler_failed',
      message: 'busy',
    }));

    await expect(deliverDocument(storedEvent)).resolves.toEqual({
      type: 'handler_failed',
      message: 'busy',
    });
  });

  it('reports data that does not parse, without delivering it', async () => {
    const { received, deliverDocument } = recording();

    await expect(deliverDocument({ ...storedEvent, serializedData: '{"total":' })).resolves.toEqual(
      {
        type: 'invalid_event',
        message: expect.stringContaining('its data does not parse'),
      }
    );
    expect(received).toEqual([]);
  });

  it('reports a document it cannot read, without delivering it', async () => {
    const { received, deliverDocument } = recording();

    await expect(
      deliverDocument({
        type: 'unreadable',
        seqNo: 3,
        documentId: 'doc-3',
        reason: 'it has no source',
      })
    ).resolves.toEqual({ type: 'invalid_event', message: 'it has no source' });
    expect(received).toEqual([]);
  });

  it('reports a document from a newer version, without delivering it', async () => {
    const { received, deliverDocument } = recording();

    await expect(
      deliverDocument({ type: 'newer_version', seqNo: 3, documentId: 'doc-3', schemaVersion: 2 })
    ).resolves.toEqual({ type: 'newer_version', schemaVersion: 2 });
    expect(received).toEqual([]);
  });
});

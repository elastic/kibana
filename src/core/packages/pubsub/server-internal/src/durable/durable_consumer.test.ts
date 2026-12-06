/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PubSubEvent } from '@kbn/core-pubsub-server';
import { createDurableConsumer } from './durable_consumer';
import type { Cursor, StoredEvent } from './durable_store';

const TOPIC = 'orders.created';
const CONSUMER = 'billing.invoice';

/** Events and one cursor in memory, with the same ordering and concurrency rules as the indices. */
const createFakeStore = (topics: readonly string[]) => {
  const events: StoredEvent[] = topics.map((topic, seqNo) => ({
    id: `evt-${seqNo}`,
    topic,
    acceptedAt: '2026-12-02T00:00:00.000Z',
    data: { seqNo },
    seqNo,
  }));
  let cursor: Cursor = { position: -1, seqNo: 0, primaryTerm: 1 };

  return {
    readCheckpoint: async () => events.length - 1,
    readCursor: async () => cursor,
    readEvents: async (topic: string, after: number, upTo: number, size: number) =>
      events
        .filter((event) => event.topic === topic && event.seqNo > after && event.seqNo <= upTo)
        .slice(0, size),
    saveCursor: async (_topic: string, _consumer: string, read: Cursor, position: number) => {
      if (read.seqNo !== cursor.seqNo) {
        return false;
      }
      cursor = { position, seqNo: cursor.seqNo + 1, primaryTerm: 1 };
      return true;
    },
    position: () => cursor.position,
    /** Another node moving the cursor. */
    moveCursor: (position: number) => {
      cursor = { position, seqNo: cursor.seqNo + 1, primaryTerm: 1 };
    },
  };
};

const recordingHandler = () => {
  const received: string[] = [];
  const deliver = async ({ id }: PubSubEvent<unknown>) => {
    received.push(id);
  };
  return { received, deliver };
};

describe('createDurableConsumer', () => {
  it('delivers the events of its topic in order and moves past the other topics', async () => {
    const store = createFakeStore([TOPIC, 'other', TOPIC, 'other']);
    const { received, deliver } = recordingHandler();
    const consumer = createDurableConsumer({ store, topic: TOPIC, consumer: CONSUMER, deliver });

    await expect(consumer.processBatch()).resolves.toEqual({
      delivered: 2,
      hasMore: false,
      error: undefined,
    });
    expect(received).toEqual(['evt-0', 'evt-2']);
    expect(store.position()).toBe(3);
  });

  it('does nothing when the cursor is at the end', async () => {
    const store = createFakeStore([TOPIC]);
    const { received, deliver } = recordingHandler();
    const consumer = createDurableConsumer({ store, topic: TOPIC, consumer: CONSUMER, deliver });
    await consumer.processBatch();

    await expect(consumer.processBatch()).resolves.toEqual({ delivered: 0, hasMore: false });
    expect(received).toEqual(['evt-0']);
  });

  it('keeps the cursor before a failing event and delivers it again on the next batch', async () => {
    const store = createFakeStore([TOPIC, TOPIC, TOPIC]);
    const received: string[] = [];
    let failures = 1;
    const deliver = async ({ id }: PubSubEvent<unknown>) => {
      if (id === 'evt-1' && failures-- > 0) {
        throw new Error('downstream unavailable');
      }
      received.push(id);
    };
    const consumer = createDurableConsumer({ store, topic: TOPIC, consumer: CONSUMER, deliver });

    const failed = await consumer.processBatch();
    expect(failed).toMatchObject({ delivered: 1, hasMore: false });
    expect(failed.error?.message).toBe('downstream unavailable');
    expect(store.position()).toBe(0);

    await consumer.processBatch();
    expect(received).toEqual(['evt-0', 'evt-1', 'evt-2']);
    expect(store.position()).toBe(2);
  });

  it('asks for another batch when the batch size is reached', async () => {
    const store = createFakeStore([TOPIC, TOPIC, TOPIC]);
    const { received, deliver } = recordingHandler();
    const consumer = createDurableConsumer({ store, topic: TOPIC, consumer: CONSUMER, deliver });

    await expect(consumer.processBatch({ batchSize: 2 })).resolves.toMatchObject({
      delivered: 2,
      hasMore: true,
    });
    expect(store.position()).toBe(1);

    await consumer.processBatch({ batchSize: 2 });
    expect(received).toEqual(['evt-0', 'evt-1', 'evt-2']);
  });

  it('leaves the cursor to the runner that moved it first', async () => {
    const store = createFakeStore([TOPIC, TOPIC]);
    const consumer = createDurableConsumer({
      store,
      topic: TOPIC,
      consumer: CONSUMER,
      deliver: async ({ id }) => {
        if (id === 'evt-0') {
          store.moveCursor(1);
        }
      },
    });

    await expect(consumer.processBatch()).resolves.toMatchObject({ lostCursor: true });
    expect(store.position()).toBe(1);
  });
});

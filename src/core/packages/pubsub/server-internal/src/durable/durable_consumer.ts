/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PubSubEvent } from '@kbn/core-pubsub-server';
import type { DurableStore, StoredEvent } from './durable_store';

export const DEFAULT_BATCH_SIZE = 100;
export const DEFAULT_BATCH_TIME_BUDGET_MS = 10_000;

/** What one batch did. `hasMore` asks the caller to run another batch straight away. */
export interface BatchResult {
  readonly delivered: number;
  readonly hasMore: boolean;
  /** The handler failed on the event after the last delivered one. The cursor stays before it. */
  readonly error?: Error;
  /** Another runner moved the cursor during this batch; its position won. */
  readonly lostCursor?: boolean;
}

export interface BatchOptions {
  readonly batchSize?: number;
  readonly timeBudgetMs?: number;
  /** Stops delivering, and saves progress, once aborted. */
  readonly signal?: AbortSignal;
}

/** An at-least-once subscription: a named consumer, its handler, and its durable cursor. */
export interface DurableConsumer {
  readonly topic: string;
  /** Full consumer name, `${pluginId}.${consumer}`. */
  readonly consumer: string;
  /** Reads the events after the cursor, hands them to the handler in order, and moves the cursor. */
  processBatch(options?: BatchOptions): Promise<BatchResult>;
}

interface DeliveryProgress {
  readonly position: number;
  readonly delivered: number;
  readonly error?: Error;
}

const toEvent = ({ id, topic, acceptedAt, data }: StoredEvent): PubSubEvent<unknown> =>
  Object.freeze({ id, topic, acceptedAt, data });

/**
 * Builds a consumer whose batches are safe to run concurrently on several nodes: the cursor is
 * saved with optimistic concurrency, so at worst some events are handled twice, never skipped.
 */
export const createDurableConsumer = ({
  store,
  topic,
  consumer,
  deliver,
}: {
  readonly store: Pick<DurableStore, 'readCursor' | 'readCheckpoint' | 'readEvents' | 'saveCursor'>;
  readonly topic: string;
  readonly consumer: string;
  readonly deliver: (event: PubSubEvent<unknown>) => Promise<void>;
}): DurableConsumer => {
  const deliverInOrder = async (
    events: readonly StoredEvent[],
    from: number,
    deadline: number,
    signal?: AbortSignal
  ): Promise<DeliveryProgress> =>
    events.reduce<Promise<DeliveryProgress>>(
      async (previous, event) => {
        const progress = await previous;
        if (progress.error || signal?.aborted || Date.now() > deadline) {
          return progress;
        }

        try {
          await deliver(toEvent(event));
          return { position: event.seqNo, delivered: progress.delivered + 1 };
        } catch (error) {
          return { ...progress, error: error instanceof Error ? error : new Error(String(error)) };
        }
      },
      Promise.resolve({ position: from, delivered: 0 })
    );

  const processBatch = async ({
    batchSize = DEFAULT_BATCH_SIZE,
    timeBudgetMs = DEFAULT_BATCH_TIME_BUDGET_MS,
    signal,
  }: BatchOptions = {}): Promise<BatchResult> => {
    const deadline = Date.now() + timeBudgetMs;
    const cursor = await store.readCursor(topic, consumer);
    const checkpoint = await store.readCheckpoint();
    if (checkpoint <= cursor.position) {
      return { delivered: 0, hasMore: false };
    }

    const events = await store.readEvents(topic, cursor.position, checkpoint, batchSize);
    const progress = await deliverInOrder(events, cursor.position, deadline, signal);
    const readEverything = events.length < batchSize && progress.delivered === events.length;
    // Events of other topics up to the checkpoint are skipped too, so they are not scanned again.
    const position = readEverything ? checkpoint : progress.position;

    const saved =
      position === cursor.position || (await store.saveCursor(topic, consumer, cursor, position));
    if (!saved) {
      return { delivered: progress.delivered, hasMore: false, lostCursor: true };
    }

    return {
      delivered: progress.delivered,
      hasMore: !progress.error && !readEverything,
      error: progress.error,
    };
  };

  return { topic, consumer, processBatch };
};

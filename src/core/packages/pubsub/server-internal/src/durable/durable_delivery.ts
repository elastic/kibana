/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Logger } from '@kbn/logging';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type { PubSubEvent } from '@kbn/core-pubsub-server';
import { createDurableConsumer, type DurableConsumer } from './durable_consumer';
import { DurableStore, type DurableEventInit } from './durable_store';

/** An at-least-once subscription as registered at setup. */
export interface DurableSubscription {
  readonly topic: string;
  readonly consumer: string;
  readonly deliver: (event: PubSubEvent<unknown>) => Promise<void>;
}

/**
 * Durable topics and at-least-once consumers on this node. Running the consumers' batches is left
 * to an orchestrator.
 */
export class DurableDelivery {
  private store: DurableStore | undefined;
  private ready: Promise<void> | undefined;
  private consumerList: readonly DurableConsumer[] = [];

  constructor(private readonly logger: Logger) {}

  /**
   * Creates the indices, then a cursor for each consumer that has none yet, at the current end of
   * the events index. Publishing waits for this, so a consumer shipped with its topic sees the
   * topic's first event.
   */
  public start(client: ElasticsearchClient, subscriptions: readonly DurableSubscription[]): void {
    const store = new DurableStore(client);
    this.store = store;
    this.consumerList = subscriptions
      .map((subscription) => createDurableConsumer({ store, ...subscription }))
      .map((consumer) => ({
        ...consumer,
        processBatch: async (options) => {
          await this.whenReady();
          return consumer.processBatch(options);
        },
      }));

    this.ready = (async () => {
      await store.ensureIndices();
      const checkpoint = await store.readCheckpoint();
      await Promise.all(
        subscriptions.map(({ topic, consumer }) => store.ensureCursor(topic, consumer, checkpoint))
      );
    })();

    this.ready.catch((error: Error) => {
      this.logger.error(`Durable pubsub failed to start: ${error.message}`);
    });
  }

  public get consumers(): readonly DurableConsumer[] {
    return this.consumerList;
  }

  /** The store, once indices and cursors exist. Rejects if they could not be created. */
  public async whenReady(): Promise<DurableStore> {
    if (!this.store || !this.ready) {
      throw new Error('Durable pubsub is not started.');
    }

    await this.ready;
    return this.store;
  }

  public async append(event: DurableEventInit): Promise<{ acceptedAt: string }> {
    const store = await this.whenReady();
    return store.append(event);
  }
}

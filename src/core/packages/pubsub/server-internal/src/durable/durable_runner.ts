/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Logger } from '@kbn/logging';
import type { BatchResult, DurableConsumer } from './durable_consumer';
import type { Claim, DurableStore } from './durable_store';

export const CLAIM_LEASE_MS = 30_000;
/** Claims are renewed this often, and held consumers run then even if no wake-up arrived. */
export const CLAIM_REFRESH_INTERVAL_MS = 10_000;
/** Pause after a failed batch or a failed long poll before trying again. */
export const FAILURE_DELAY_MS = 5_000;
/** Stays below the ES client's default 30 s request timeout. */
const CHECKPOINT_POLL_TIMEOUT = '20s';

export type DurableRunnerStore = Pick<
  DurableStore,
  'waitForCheckpoint' | 'readClaim' | 'writeClaim' | 'releaseClaim'
>;

export interface DurableRunnerOptions {
  /** Identifies this Kibana node in claims. */
  readonly nodeId: string;
  readonly consumers: readonly DurableConsumer[];
  readonly logger: Logger;
}

interface HeldClaim {
  claim: Claim;
  /** Aborted when the claim is lost or the runner stops. */
  readonly controller: AbortController;
  running?: Promise<void>;
  /** A wake-up arrived while running; run again once done. */
  wakeAgain: boolean;
}

/** Resolves after `ms`, or as soon as `signal` aborts. */
const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });

/**
 * Runs the at-least-once consumers this node holds a claim for, so that at most one node runs a
 * consumer at a time. One long poll on the events checkpoint wakes every held consumer; a periodic
 * refresh renews claims, takes over expired ones, and runs the held consumers in case a wake-up
 * was missed. Losing a race for a claim can only cause duplicates: the cursor itself is saved
 * with optimistic concurrency.
 */
export class DurableRunner {
  private readonly stopController = new AbortController();
  private readonly held = new Map<DurableConsumer, HeldClaim>();
  private store: DurableRunnerStore | undefined;
  private refreshTimer: NodeJS.Timeout | undefined;

  constructor(private readonly options: DurableRunnerOptions) {}

  public start(store: DurableRunnerStore): void {
    if (this.stopController.signal.aborted || this.options.consumers.length === 0) {
      return;
    }

    this.store = store;
    void this.refreshLoop(store);
    void this.watchCheckpoint(store);
  }

  /** Stops the consumers at the next event, then releases their claims for other nodes. */
  public async stop(): Promise<void> {
    this.stopController.abort();
    clearTimeout(this.refreshTimer);

    const held = [...this.held.entries()];
    this.held.clear();
    held.forEach(([, { controller }]) => controller.abort());

    await Promise.all(
      held.map(async ([consumer, { claim, running }]) => {
        await running;
        await this.release(consumer, claim);
      })
    );
  }

  private get stopped(): boolean {
    return this.stopController.signal.aborted;
  }

  private async refreshLoop(store: DurableRunnerStore): Promise<void> {
    await Promise.all(this.options.consumers.map((consumer) => this.refreshClaim(store, consumer)));
    this.wakeAll();

    if (!this.stopped) {
      this.refreshTimer = setTimeout(() => void this.refreshLoop(store), CLAIM_REFRESH_INTERVAL_MS);
    }
  }

  /** Renews the claim this node holds, or takes the claim if it is free or expired. */
  private async refreshClaim(store: DurableRunnerStore, consumer: DurableConsumer): Promise<void> {
    const held = this.held.get(consumer);
    const claim = await this.writeClaim(store, consumer, held?.claim).catch((error: Error) => {
      this.options.logger.warn(
        `Pubsub consumer "${consumer.consumer}" could not refresh its claim: ${error.message}`
      );
      return undefined;
    });

    if (!claim) {
      if (held) {
        this.drop(consumer, held, 'lost its claim');
      }
      return;
    }

    if (this.stopped) {
      await this.release(consumer, claim);
      return;
    }

    if (held) {
      held.claim = claim;
      return;
    }

    this.options.logger.debug(`Pubsub consumer "${consumer.consumer}" claimed by this node.`);
    this.held.set(consumer, { claim, controller: new AbortController(), wakeAgain: false });
  }

  private async writeClaim(
    store: DurableRunnerStore,
    { topic, consumer }: DurableConsumer,
    heldClaim: Claim | undefined
  ): Promise<Claim | undefined> {
    const { nodeId } = this.options;
    const current = heldClaim ?? (await store.readClaim(topic, consumer));
    if (current && current.owner !== nodeId && current.expiresAt > Date.now()) {
      return undefined;
    }

    return store.writeClaim(topic, consumer, nodeId, Date.now() + CLAIM_LEASE_MS, current);
  }

  private async release({ topic, consumer }: DurableConsumer, claim: Claim): Promise<void> {
    await this.store?.releaseClaim(topic, consumer, claim).catch((error: Error) => {
      this.options.logger.warn(
        `Pubsub consumer "${consumer}" could not release its claim: ${error.message}`
      );
    });
  }

  private drop(consumer: DurableConsumer, held: HeldClaim, reason: string): void {
    held.controller.abort();
    if (this.held.get(consumer) === held) {
      this.held.delete(consumer);
    }
    this.options.logger.debug(`Pubsub consumer "${consumer.consumer}" ${reason}; not running it.`);
  }

  private async watchCheckpoint(store: DurableRunnerStore): Promise<void> {
    const { signal } = this.stopController;
    let known = -1;

    while (!signal.aborted) {
      try {
        const checkpoint = await store.waitForCheckpoint(known, CHECKPOINT_POLL_TIMEOUT, signal);
        if (checkpoint > known) {
          known = checkpoint;
          this.wakeAll();
        }
      } catch (error) {
        if (!signal.aborted) {
          this.options.logger.warn(
            `Pubsub could not wait for new durable events: ${error.message}`
          );
          await sleep(FAILURE_DELAY_MS, signal);
        }
      }
    }
  }

  private wakeAll(): void {
    this.held.forEach((held, consumer) => this.wake(consumer, held));
  }

  private wake(consumer: DurableConsumer, held: HeldClaim): void {
    if (held.running) {
      held.wakeAgain = true;
      return;
    }

    held.running = this.run(consumer, held).finally(() => {
      held.running = undefined;
    });
  }

  private async run(consumer: DurableConsumer, held: HeldClaim): Promise<void> {
    const { signal } = held.controller;
    do {
      held.wakeAgain = false;
      await this.runUntilCaughtUp(consumer, held);
    } while (held.wakeAgain && !signal.aborted);
  }

  private async runUntilCaughtUp(consumer: DurableConsumer, held: HeldClaim): Promise<void> {
    const { signal } = held.controller;

    while (!signal.aborted) {
      const { hasMore, error, lostCursor } = await consumer
        .processBatch({ signal })
        .catch((thrown: Error): BatchResult => ({ delivered: 0, hasMore: false, error: thrown }));

      if (lostCursor) {
        this.drop(consumer, held, 'had its cursor moved by another node');
        return;
      }
      if (error) {
        this.options.logger.error(
          `Pubsub consumer "${consumer.consumer}" failed on topic "${consumer.topic}": ${error.message}`
        );
        await sleep(FAILURE_DELAY_MS, signal);
      } else if (!hasMore) {
        return;
      }
    }
  }
}

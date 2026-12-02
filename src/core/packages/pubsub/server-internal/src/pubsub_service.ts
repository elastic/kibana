/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Logger } from '@kbn/logging';
import type { CoreContext, CoreService } from '@kbn/core-base-server-internal';
import type { ElasticsearchServiceStart } from '@kbn/core-elasticsearch-server';
import {
  assertTopicName,
  PUBSUB_MAX_ID_LENGTH,
  type PubSubDurableDelegate,
  type PubSubEvent,
  type PubSubEventInit,
  type PubSubPublishResult,
  type PubSubSubscription,
  type PubSubTopicOptions,
  type Topic,
} from '@kbn/core-pubsub-server';
import { scopeConsumerName } from './consumer_name';
import { DurableDelivery } from './durable';
import { findJsonRoundTripMismatch } from './json_round_trip';
import { runWithoutRequestContext } from './run_without_request_context';
import type { InternalPubSubSetup, InternalPubSubStart } from './internal_contracts';

/** @internal */
export interface PubSubStartDeps {
  readonly elasticsearch: Pick<ElasticsearchServiceStart, 'client'>;
}

interface RegisteredTopic {
  /** The plugin that registered the topic. Kept for diagnostics; it does not restrict publishing. */
  readonly pluginId: string;
  readonly durable: boolean;
}

type Phase = 'created' | 'setup' | 'started' | 'stopped';

type SubscriptionHandler = (event: PubSubEvent<unknown>) => void | Promise<void>;

/** An accepted event as queued: the data stays serialized until each consumer gets its own copy. */
interface AcceptedEvent {
  readonly id: string;
  readonly topic: string;
  readonly acceptedAt: string;
  readonly serializedData: string;
}

interface Subscription {
  readonly topic: string;
  /** Full consumer name, `${pluginId}.${consumer}`. */
  readonly consumer: string;
  readonly handler: SubscriptionHandler;
  readonly delivery: 'in-process' | 'at-least-once';
  readonly queue: AcceptedEvent[];
  running: boolean;
  /** Events dropped since this queue last drained, while it was at the cap. */
  droppedWhileFull: number;
}

/** Pending events per consumer, not counting the one already in flight. */
export const PUBSUB_MAX_PENDING_EVENTS = 1000;

/** UTF-8 byte size of `JSON.stringify(data)`. */
export const PUBSUB_MAX_DATA_BYTES = 256 * 1024;

/** The only plugin allowed to run `at-least-once` consumers. */
export const PUBSUB_DURABLE_DELEGATE_PLUGIN_ID = 'pubsubTaskManager';

/** @internal */
export class PubSubService implements CoreService<InternalPubSubSetup, InternalPubSubStart> {
  private readonly logger: Logger;
  private readonly topics = new Map<string, RegisteredTopic>();
  private readonly subscriptions: Subscription[] = [];
  /** In dev mode, data that does not survive the JSON round trip is rejected instead of delivered mangled. */
  private readonly checkJsonRoundTrip: boolean;
  private readonly durable: DurableDelivery;
  private durableDelegate: PubSubDurableDelegate | undefined;
  private phase: Phase = 'created';

  constructor(coreContext: CoreContext) {
    this.logger = coreContext.logger.get('pubsub');
    this.checkJsonRoundTrip = coreContext.env.mode.dev;
    this.durable = new DurableDelivery(this.logger.get('durable'));
  }

  public setup(): InternalPubSubSetup {
    if (this.phase !== 'created') {
      throw new Error('Pubsub setup can only be called once.');
    }

    this.phase = 'setup';
    this.logger.debug('Setting up pubsub service');

    return {
      registerTopic: (pluginId, topic, options) => {
        this.registerTopic(pluginId, topic, options);
      },
      subscribe: (pluginId, topic, subscription) => {
        this.subscribe(pluginId, topic, subscription);
      },
      registerDurableDelegate: (pluginId, delegate) => {
        this.registerDurableDelegate(pluginId, delegate);
      },
    };
  }

  public start({ elasticsearch }: PubSubStartDeps): InternalPubSubStart {
    if (this.phase !== 'setup') {
      throw new Error('Pubsub cannot start before setup.');
    }

    this.subscriptions
      .filter((subscription) => !this.topics.has(subscription.topic))
      .forEach((subscription) => {
        this.logger.warn(
          `Pubsub consumer "${subscription.consumer}" subscribed to topic "${subscription.topic}", which no plugin registered. It will receive no events.`
        );
      });

    const atLeastOnce = this.subscriptions.filter(
      ({ delivery, topic }) => delivery === 'at-least-once' && this.topics.has(topic)
    );
    atLeastOnce
      .filter(({ topic }) => !this.topics.get(topic)?.durable)
      .forEach(({ consumer, topic }) => {
        this.logger.warn(
          `Pubsub consumer "${consumer}" asked for at-least-once delivery on topic "${topic}", which is not durable. It will receive no events.`
        );
      });

    if ([...this.topics.values()].some(({ durable }) => durable)) {
      this.durable.start(
        elasticsearch.client.asInternalUser,
        atLeastOnce
          .filter(({ topic }) => this.topics.get(topic)?.durable)
          .map(({ topic, consumer, handler }) => ({
            topic,
            consumer,
            deliver: async (event) => {
              await runWithoutRequestContext(() => handler(event));
            },
          }))
      );
    }

    if (this.durableDelegate) {
      this.durableDelegate.onStart(this.durable.consumers);
    } else if (this.durable.consumers.length > 0) {
      this.logger.warn(
        `No plugin runs at-least-once pubsub consumers (is "${PUBSUB_DURABLE_DELEGATE_PLUGIN_ID}" disabled?). Their events are stored but not delivered.`
      );
    }

    this.phase = 'started';

    return {
      publish: (pluginId, topic, init) => this.publish(pluginId, topic, init),
    };
  }

  public stop(): void {
    this.phase = 'stopped';
  }

  private async publish<TData>(
    pluginId: string,
    topic: Topic<TData>,
    init: PubSubEventInit<TData>
  ): Promise<PubSubPublishResult> {
    if (this.phase !== 'started' && this.phase !== 'stopped') {
      throw new Error('Pubsub publish is only available after start.');
    }

    const registered = this.topics.get(topic.name);
    if (!registered) {
      throw new Error(`Topic "${topic.name}" is not registered.`);
    }

    this.assertEventId(init.id);
    const serializedData = this.serializeData(init.data);
    if (this.checkJsonRoundTrip) {
      this.assertJsonRoundTrip(topic.name, init.data, serializedData);
    }

    if (this.phase === 'stopped') {
      this.logger.debug(
        `Dropping pubsub event "${init.id}" on topic "${topic.name}" from plugin "${pluginId}" because Kibana is stopping.`
      );
      return { id: init.id, acceptedAt: new Date().toISOString() };
    }

    const accepted: AcceptedEvent = {
      id: init.id,
      topic: topic.name,
      acceptedAt: new Date().toISOString(),
      serializedData,
    };
    // A duplicate of a stored event keeps the first `acceptedAt`.
    const event: AcceptedEvent = registered.durable
      ? {
          ...accepted,
          ...(await this.durable.append({ ...accepted, publishedBy: pluginId })),
        }
      : accepted;
    if (registered.durable) {
      this.durableDelegate?.onPublish(topic.name);
    }

    this.logger.trace(
      `Plugin "${pluginId}" published event "${event.id}" on topic "${topic.name}".`
    );
    this.enqueue(event);

    return { id: event.id, acceptedAt: event.acceptedAt };
  }

  private registerTopic<TData>(
    pluginId: string,
    topic: Topic<TData>,
    { durable = false }: PubSubTopicOptions = {}
  ): void {
    if (this.phase !== 'setup') {
      throw new Error(`Cannot register topic "${topic.name}" outside of setup.`);
    }

    // A cast can still skip `defineTopic`. Re-check the name here.
    assertTopicName(topic.name);

    const registered = this.topics.get(topic.name);
    if (registered) {
      throw new Error(`Topic "${topic.name}" is already registered by "${registered.pluginId}".`);
    }

    this.topics.set(topic.name, { pluginId, durable });
  }

  private subscribe<TData>(
    pluginId: string,
    topic: Topic<TData>,
    { consumer, handler, delivery = 'in-process' }: PubSubSubscription<TData>
  ): void {
    if (this.phase !== 'setup') {
      throw new Error(
        `Cannot subscribe consumer "${consumer}" to topic "${topic.name}" outside of setup.`
      );
    }

    // A cast can still skip `defineTopic`. Re-check the name here.
    assertTopicName(topic.name);

    const scopedConsumer = scopeConsumerName(pluginId, consumer);
    const alreadySubscribed = this.subscriptions.some(
      (subscription) =>
        subscription.topic === topic.name && subscription.consumer === scopedConsumer
    );
    if (alreadySubscribed) {
      throw new Error(
        `Consumer "${scopedConsumer}" is already subscribed to topic "${topic.name}".`
      );
    }

    this.subscriptions.push({
      topic: topic.name,
      consumer: scopedConsumer,
      handler: (event) => handler(event as PubSubEvent<TData>),
      delivery,
      queue: [],
      running: false,
      droppedWhileFull: 0,
    });
    if (delivery === 'at-least-once') {
      this.durableDelegate?.onSubscribe({ topic: topic.name, consumer: scopedConsumer });
    }
  }

  /**
   * Subscriptions and the delegate are both registered during setup, in plugin order. Replaying the
   * earlier subscriptions here, and forwarding the later ones from `subscribe`, lets the delegate
   * learn about all of them before any plugin starts.
   */
  private registerDurableDelegate(pluginId: string, delegate: PubSubDurableDelegate): void {
    if (this.phase !== 'setup') {
      throw new Error('Cannot register the durable pubsub delegate outside of setup.');
    }
    if (pluginId !== PUBSUB_DURABLE_DELEGATE_PLUGIN_ID) {
      throw new Error(`Plugin "${pluginId}" is not allowed to register a durable pubsub delegate.`);
    }
    if (this.durableDelegate) {
      throw new Error('A durable pubsub delegate is already registered.');
    }

    this.durableDelegate = delegate;
    this.subscriptions
      .filter(({ delivery }) => delivery === 'at-least-once')
      .forEach(({ topic, consumer }) => delegate.onSubscribe({ topic, consumer }));
  }

  private enqueue(event: AcceptedEvent): void {
    this.subscriptions
      .filter(({ topic, delivery }) => topic === event.topic && delivery === 'in-process')
      .forEach((subscription) => {
        if (subscription.queue.length >= PUBSUB_MAX_PENDING_EVENTS) {
          this.noteQueueFull(subscription, event.topic);
          return;
        }

        subscription.queue.push(event);
        this.schedule(subscription);
      });
  }

  private schedule(subscription: Subscription): void {
    if (subscription.running || this.phase !== 'started') {
      return;
    }

    subscription.running = true;
    runWithoutRequestContext(() => {
      setImmediate(() => {
        void this.drain(subscription);
      });
    });
  }

  private async drain(subscription: Subscription): Promise<void> {
    while (this.phase === 'started') {
      const accepted = subscription.queue.shift();
      if (!accepted) {
        break;
      }

      const event = this.deliverable(accepted);
      try {
        await runWithoutRequestContext(() => subscription.handler(event));
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'unknown failure';
        this.logger.error(
          `Pubsub consumer "${subscription.consumer}" failed handling topic "${event.topic}" event "${event.id}": ${detail}`
        );
      }
    }

    subscription.running = false;
    this.logDroppedWhileFull(subscription);
  }

  /** Warn on the first drop, then count the rest until the queue drains. */
  private noteQueueFull(subscription: Subscription, topic: string): void {
    subscription.droppedWhileFull += 1;
    if (subscription.droppedWhileFull > 1) {
      return;
    }

    this.logger.warn(
      `Pubsub consumer "${subscription.consumer}" on topic "${topic}" has ${PUBSUB_MAX_PENDING_EVENTS} events waiting; further events for it will be dropped until the queue drains.`
    );
  }

  private logDroppedWhileFull(subscription: Subscription): void {
    if (subscription.droppedWhileFull === 0) {
      return;
    }

    const dropped = subscription.droppedWhileFull;
    subscription.droppedWhileFull = 0;
    this.logger.warn(
      `Pubsub consumer "${subscription.consumer}" on topic "${
        subscription.topic
      }" dropped ${dropped} ${dropped === 1 ? 'event' : 'events'} while its queue was full.`
    );
  }

  /** Each consumer gets its own parsed copy, as it would from a durable store. */
  private deliverable({
    id,
    topic,
    acceptedAt,
    serializedData,
  }: AcceptedEvent): PubSubEvent<unknown> {
    return Object.freeze({ id, topic, acceptedAt, data: JSON.parse(serializedData) });
  }

  private assertEventId(id: string): void {
    if (typeof id !== 'string' || id.length === 0) {
      throw new Error('Pubsub event id must be a non-empty string.');
    }

    if (id.length > PUBSUB_MAX_ID_LENGTH) {
      throw new Error(
        `Pubsub event id is ${id.length} UTF-16 code units, which exceeds the ${PUBSUB_MAX_ID_LENGTH} UTF-16 code unit limit.`
      );
    }
  }

  private serializeData<TData>(data: TData): string {
    const serialized = this.tryStringify(data);
    if (serialized === undefined) {
      throw new Error('Pubsub event data must be JSON-serializable.');
    }

    const bytes = Buffer.byteLength(serialized, 'utf8');
    if (bytes > PUBSUB_MAX_DATA_BYTES) {
      throw new Error(
        `Pubsub event data is ${bytes} bytes, which exceeds the ${PUBSUB_MAX_DATA_BYTES} byte limit.`
      );
    }

    return serialized;
  }

  /**
   * Consumers get `JSON.parse(serialized)`, so anything the type system let through that JSON
   * cannot represent (`Date`, `Map`, class instances, `NaN`, `undefined` array items, ...) would
   * arrive as something else. Dev mode fails the publish and names the offending path; production
   * delivers what JSON produced.
   */
  private assertJsonRoundTrip(topic: string, data: unknown, serialized: string): void {
    const found = findJsonRoundTripMismatch(data, JSON.parse(serialized));
    if (found) {
      throw new Error(
        `Pubsub event data on topic "${topic}" does not survive the JSON round trip: ${found}. ` +
          'Use only plain objects, arrays, strings, finite numbers, booleans and null. ' +
          'This check only runs in development mode.'
      );
    }
  }

  /** `JSON.stringify` throws on cycles and BigInt, and returns `undefined` for non-JSON values. */
  private tryStringify<TData>(data: TData): string | undefined {
    try {
      return JSON.stringify(data);
    } catch {
      return undefined;
    }
  }
}

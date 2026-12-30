/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  ElasticsearchCapabilities,
  ElasticsearchClient,
} from '@kbn/core-elasticsearch-server';
import type { PubSubEventInit, PubSubSubscription, Topic } from '@kbn/core-pubsub-server';

/**
 * Topic options not exposed to plugins yet: durable topics become public with the first
 * subscription mode that reads them back from Elasticsearch.
 *
 * @internal
 */
export interface InternalPubSubTopicOptions {
  /**
   * Store the topic's events in Elasticsearch before `publish` resolves. Defaults to `false`.
   */
  readonly durable?: boolean;
}

/**
 * Subscription options not exposed to plugins yet, like durable topics.
 *
 * @internal
 */
export interface InternalPubSubSubscriptionOptions {
  /**
   * `broadcast`: every node handles each event of a durable topic. Required on durable topics, and
   * rejected on the others. Without it, the subscription is delivered in memory, on the publishing
   * node, which durable topics do not accept.
   */
  readonly mode?: 'broadcast';
}

/**
 * Setup contract consumed by the plugin context, which adds the calling plugin id.
 * The plugin id is kept for diagnostics and telemetry. It does not make the plugin the owner of the topic.
 *
 * @internal
 */
export interface InternalPubSubSetup {
  registerTopic<TData>(
    pluginId: string,
    topic: Topic<TData>,
    options?: InternalPubSubTopicOptions
  ): void;
  /** `subscription.consumer` is plugin-local; the service stores it as `${pluginId}.${consumer}`. */
  subscribe<TData>(
    pluginId: string,
    topic: Topic<TData>,
    subscription: PubSubSubscription<TData>,
    options?: InternalPubSubSubscriptionOptions
  ): void;
}

/** @internal */
export interface PubSubStartDeps {
  /** Only used when a durable topic is registered. */
  readonly elasticsearchClient: ElasticsearchClient;
  readonly esCapabilities: ElasticsearchCapabilities;
}

/**
 * Start contract consumed by the plugin context, which adds the calling plugin id.
 *
 * @internal
 */
export interface InternalPubSubStart {
  publish<TData>(
    pluginId: string,
    topic: Topic<TData>,
    event: PubSubEventInit<TData>
  ): Promise<void>;
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createHash } from 'crypto';
import { errors } from '@elastic/elasticsearch';
import type {
  ElasticsearchCapabilities,
  ElasticsearchClient,
} from '@kbn/core-elasticsearch-server';
import { retryTransientEsErrors } from '@kbn/core-elasticsearch-server-utils';
import type { Logger } from '@kbn/logging';
import {
  EVENT_SCHEMA_VERSION,
  EVENTS_CONCRETE_INDEX,
  EVENTS_INDEX,
  eventsMappings,
  getEventsSettings,
  type EventDocument,
} from './events_index';

/** An accepted event, before it is stored. */
export interface EventToStore {
  readonly topic: string;
  readonly publisher: string;
  readonly id: string;
  readonly acceptedAt: string;
  readonly serializedData: string;
}

/** `already_stored` when an event with the same `(topic, publisher, id)` was stored by an earlier call. */
export type AppendResult = 'stored' | 'already_stored';

/** Stores the events of durable topics. */
export interface EventStore {
  /**
   * Creates the events index if missing, and fails if it can not keep events in order. Transient
   * Elasticsearch errors are retried a few times.
   */
  ensureIndex(): Promise<void>;
  /**
   * Stores the event once per `(topic, publisher, id)`. A reused id is taken as a retry of the
   * stored event, whatever its data, and changes nothing. Transient Elasticsearch errors are
   * retried a few times.
   */
  append(event: EventToStore): Promise<AppendResult>;
}

/** Newlines can not appear in topic names nor plugin ids, so the parts can not run into each other. */
const documentId = ({ topic, publisher, id }: EventToStore): string =>
  createHash('sha256').update(`${topic}\n${publisher}\n${id}`).digest('hex');

const isResponseError = (error: Error): error is errors.ResponseError =>
  error instanceof errors.ResponseError;

const isConflict = (error: Error): boolean => isResponseError(error) && error.statusCode === 409;

const isNotFound = (error: Error): boolean => isResponseError(error) && error.statusCode === 404;

const isAlreadyExists = (error: Error): boolean =>
  isResponseError(error) && error.body?.error?.type === 'resource_already_exists_exception';

export const createEventStore = (
  client: ElasticsearchClient,
  logger: Logger,
  esCapabilities: ElasticsearchCapabilities
): EventStore => {
  const createIndex = async (): Promise<boolean> => {
    try {
      await client.indices.create({
        index: EVENTS_CONCRETE_INDEX,
        aliases: { [EVENTS_INDEX]: {} },
        settings: getEventsSettings(esCapabilities),
        mappings: eventsMappings,
      });
      return true;
    } catch (error) {
      if (isAlreadyExists(error)) {
        return false;
      }
      throw error;
    }
  };

  /**
   * Kibana creates the index and its alias together, and restoring the feature state restores both.
   * An index without its alias was tampered with, so its contents can not be trusted.
   */
  const getIndexSettings = async () => {
    try {
      return Object.entries(await client.indices.getSettings({ index: EVENTS_INDEX }));
    } catch (error) {
      if (isNotFound(error)) {
        throw new Error(
          `Index "${EVENTS_CONCRETE_INDEX}" exists without its alias "${EVENTS_INDEX}". Restore the Kibana feature state from a snapshot, or delete the index.`
        );
      }
      throw error;
    }
  };

  const assertUsableIndex = async (): Promise<void> => {
    const indices = await getIndexSettings();
    const names = indices.map(([name]) => name);
    if (names.length !== 1 || names[0] !== EVENTS_CONCRETE_INDEX) {
      throw new Error(
        `Alias "${EVENTS_INDEX}" points to [${names.join(', ')}]. Durable pubsub topics need it on "${EVENTS_CONCRETE_INDEX}" only.`
      );
    }
    const [[, { settings }]] = indices;
    const shardsSetting = settings?.index?.number_of_shards;
    // Serverless may hide the setting. Only Kibana can create the index there, without it.
    if (shardsSetting === undefined && esCapabilities.serverless) {
      return;
    }
    const shards = Number(shardsSetting);
    if (shards !== 1) {
      throw new Error(
        `Index "${EVENTS_CONCRETE_INDEX}" has ${shards} primary shards. Durable pubsub topics need exactly one, to keep events in order. Delete or restore the index with a single primary shard.`
      );
    }
  };

  const prepareIndex = async (): Promise<void> => {
    const created = await createIndex();
    if (created) {
      return;
    }
    await assertUsableIndex();
  };

  const ensureIndex = (): Promise<void> =>
    retryTransientEsErrors(prepareIndex, { logger, operation: `Preparing index ${EVENTS_INDEX}` });

  /**
   * Safe to repeat. A conflict after a failed attempt means that attempt's write landed despite
   * the error, so the event counts as stored by this call.
   */
  const tryAppend = async (event: EventToStore, isRetry: boolean): Promise<AppendResult> => {
    const id = documentId(event);
    const document: EventDocument = {
      schema_version: EVENT_SCHEMA_VERSION,
      topic: event.topic,
      publisher: event.publisher,
      event_id: event.id,
      accepted_at: event.acceptedAt,
      data: event.serializedData,
    };

    try {
      await client.create(
        { index: EVENTS_INDEX, id, document, refresh: false, require_alias: true },
        // The transport would retry on its own, hiding which attempt a conflict follows.
        { maxRetries: 0 }
      );
      return 'stored';
    } catch (error) {
      if (!isConflict(error)) {
        throw error;
      }
      return isRetry ? 'stored' : 'already_stored';
    }
  };

  const append = (event: EventToStore): Promise<AppendResult> => {
    let attempts = 0;
    return retryTransientEsErrors(() => tryAppend(event, attempts++ > 0), {
      logger,
      operation: `Storing pubsub event "${event.id}" on topic "${event.topic}"`,
    });
  };

  return { ensureIndex, append };
};

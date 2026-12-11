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
import { stableStringify } from '@kbn/std';
import {
  EVENT_SCHEMA_VERSION,
  EVENTS_CONCRETE_INDEX,
  EVENTS_INDEX,
  EVENTS_MAPPING_VERSION,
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

/** Stores the events of durable topics. */
export interface EventStore {
  /**
   * Creates the events index if missing, and fails if it can not keep events in order. Transient
   * Elasticsearch errors are retried a few times.
   */
  ensureIndex(): Promise<void>;
  /**
   * Stores the event once per `(topic, publisher, id)`. Storing the same event again resolves with
   * the original `acceptedAt`; the same id with different data rejects. Transient Elasticsearch
   * errors are retried a few times.
   */
  append(event: EventToStore): Promise<{ readonly acceptedAt: string }>;
}

/** Newlines can not appear in topic names nor plugin ids, so the parts can not run into each other. */
const documentId = ({ topic, publisher, id }: EventToStore): string =>
  createHash('sha256').update(`${topic}\n${publisher}\n${id}`).digest('hex');

const isResponseError = (error: Error): error is errors.ResponseError =>
  error instanceof errors.ResponseError;

const isConflict = (error: Error): boolean => isResponseError(error) && error.statusCode === 409;

const isAlreadyExists = (error: Error): boolean =>
  isResponseError(error) && error.body?.error?.type === 'resource_already_exists_exception';

/** Compares two serialized JSON values, regardless of the order of object keys. */
const sameData = (serialized: string, other: string): boolean =>
  stableStringify(JSON.parse(serialized)) === stableStringify(JSON.parse(other));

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
  const assertAlias = async (): Promise<void> => {
    const exists = await client.indices.existsAlias({ name: EVENTS_INDEX });
    if (!exists) {
      throw new Error(
        `Index "${EVENTS_CONCRETE_INDEX}" exists without its alias "${EVENTS_INDEX}". Restore the Kibana feature state from a snapshot, or delete the index.`
      );
    }
  };

  const assertSingleShard = async (): Promise<void> => {
    const indices = Object.entries(await client.indices.getSettings({ index: EVENTS_INDEX }));
    if (indices.length !== 1) {
      throw new Error(
        `Alias "${EVENTS_INDEX}" points to ${indices.length} indices. Durable pubsub topics need exactly one.`
      );
    }
    const [[name, { settings }]] = indices;
    const shardsSetting = settings?.index?.number_of_shards;
    // Serverless may hide the setting. Only Kibana can create the index there, without it.
    if (shardsSetting === undefined && esCapabilities.serverless) {
      return;
    }
    const shards = Number(shardsSetting);
    if (shards !== 1) {
      throw new Error(
        `Index "${name}" has ${shards} primary shards. Durable pubsub topics need exactly one, to keep events in order. Delete or restore the index with a single primary shard.`
      );
    }
  };

  const updateOlderMappings = async (): Promise<void> => {
    const [{ mappings }] = Object.values(await client.indices.getMapping({ index: EVENTS_INDEX }));
    const version = Number(mappings?._meta?.mapping_version ?? 0);
    if (version < EVENTS_MAPPING_VERSION) {
      await client.indices.putMapping({ index: EVENTS_INDEX, ...eventsMappings });
    }
  };

  const prepareIndex = async (): Promise<void> => {
    const created = await createIndex();
    if (created) {
      return;
    }
    await assertAlias();
    await assertSingleShard();
    await updateOlderMappings();
  };

  const ensureIndex = (): Promise<void> =>
    retryTransientEsErrors(prepareIndex, { logger, operation: `Preparing index ${EVENTS_INDEX}` });

  /**
   * Called when the document id is taken. The same data is a republish of the stored event, and
   * resolves with its `acceptedAt`; different data is a reused id, and rejects.
   */
  const checkConflict = async (
    id: string,
    event: EventToStore
  ): Promise<{ readonly acceptedAt: string }> => {
    const { found, _source: stored } = await client.get<EventDocument>(
      { index: EVENTS_INDEX, id, _source_includes: ['accepted_at', 'data'] },
      { ignore: [404] }
    );
    if (!found || !stored) {
      throw new Error(
        `Pubsub event "${event.id}" on topic "${event.topic}" was deleted while it was published again. Retry the publish.`
      );
    }
    if (sameData(stored.data, event.serializedData)) {
      return { acceptedAt: stored.accepted_at };
    }
    throw new Error(
      `Pubsub event "${event.id}" was already published by "${event.publisher}" on topic "${event.topic}" with different data.`
    );
  };

  /** Safe to repeat: a write that landed despite an error resolves through {@link checkConflict}. */
  const tryAppend = async (event: EventToStore): Promise<{ readonly acceptedAt: string }> => {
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
      await client.create({
        index: EVENTS_INDEX,
        id,
        document,
        refresh: false,
        require_alias: true,
      });
      return { acceptedAt: event.acceptedAt };
    } catch (error) {
      if (!isConflict(error)) {
        throw error;
      }
      return checkConflict(id, event);
    }
  };

  const append = (event: EventToStore): Promise<{ readonly acceptedAt: string }> =>
    retryTransientEsErrors(() => tryAppend(event), {
      logger,
      operation: `Storing pubsub event "${event.id}" on topic "${event.topic}"`,
    });

  return { ensureIndex, append };
};

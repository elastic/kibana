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
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import { retryTransientEsErrors } from '@kbn/core-elasticsearch-server-utils';
import type { Logger } from '@kbn/logging';
import { hashCanonicalJson } from './canonical_json';
import {
  EVENT_SCHEMA_VERSION,
  EVENTS_INDEX,
  EVENTS_MAPPING_VERSION,
  eventsMappings,
  eventsSettings,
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
   * the original `acceptedAt`; the same id with different data rejects.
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

export const createEventStore = (client: ElasticsearchClient, logger: Logger): EventStore => {
  const createIndex = async (): Promise<boolean> => {
    try {
      await client.indices.create({
        index: EVENTS_INDEX,
        settings: eventsSettings,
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

  const assertSingleShard = async (): Promise<void> => {
    const settings = await client.indices.getSettings({ index: EVENTS_INDEX });
    const shards = Number(settings[EVENTS_INDEX]?.settings?.index?.number_of_shards);
    if (shards !== 1) {
      throw new Error(
        `Index "${EVENTS_INDEX}" has ${shards} primary shards. Durable pubsub topics need exactly one, to keep events in order. Delete or restore the index with a single primary shard.`
      );
    }
  };

  const updateOlderMappings = async (): Promise<void> => {
    const mappings = await client.indices.getMapping({ index: EVENTS_INDEX });
    const version = Number(mappings[EVENTS_INDEX]?.mappings?._meta?.mapping_version ?? 0);
    if (version < EVENTS_MAPPING_VERSION) {
      await client.indices.putMapping({ index: EVENTS_INDEX, ...eventsMappings });
    }
  };

  const prepareIndex = async (): Promise<void> => {
    const created = await createIndex();
    if (created) {
      return;
    }
    await assertSingleShard();
    await updateOlderMappings();
  };

  const ensureIndex = (): Promise<void> =>
    retryTransientEsErrors(prepareIndex, { logger, operation: `Preparing index ${EVENTS_INDEX}` });

  const append = async (event: EventToStore): Promise<{ readonly acceptedAt: string }> => {
    const id = documentId(event);
    const dataHash = hashCanonicalJson(event.serializedData);
    const document: EventDocument = {
      schema_version: EVENT_SCHEMA_VERSION,
      topic: event.topic,
      publisher: event.publisher,
      event_id: event.id,
      accepted_at: event.acceptedAt,
      data: event.serializedData,
      data_hash: dataHash,
    };

    try {
      await client.create({ index: EVENTS_INDEX, id, document, refresh: false });
      return { acceptedAt: event.acceptedAt };
    } catch (error) {
      if (!isConflict(error)) {
        throw error;
      }
    }

    const { _source: stored } = await client.get<EventDocument>({
      index: EVENTS_INDEX,
      id,
      _source_includes: ['accepted_at', 'data_hash'],
    });
    if (!stored) {
      throw new Error(
        `Pubsub event "${event.id}" on topic "${event.topic}" was deleted while it was published again. Retry the publish.`
      );
    }
    if (stored.data_hash !== dataHash) {
      throw new Error(
        `Pubsub event "${event.id}" was already published by "${event.publisher}" on topic "${event.topic}" with different data.`
      );
    }

    return { acceptedAt: stored.accepted_at };
  };

  return { ensureIndex, append };
};

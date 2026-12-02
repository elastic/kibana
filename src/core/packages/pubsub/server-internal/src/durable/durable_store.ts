/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createHash } from 'crypto';
import { errors, type estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';

export const PUBSUB_EVENTS_INDEX = '.kibana-pubsub-events';
export const PUBSUB_CURSORS_INDEX = '.kibana-pubsub-cursors';

/** An event as published, before it is stored. */
export interface DurableEventInit {
  readonly publishedBy: string;
  readonly id: string;
  readonly topic: string;
  readonly acceptedAt: string;
  readonly serializedData: string;
}

/** An event read back from the store, with its position in the events index. */
export interface StoredEvent {
  readonly id: string;
  readonly topic: string;
  readonly acceptedAt: string;
  readonly data: unknown;
  readonly seqNo: number;
}

/** Position of a consumer: the `_seq_no` of the last event it handled, with the cursor's own version. */
export interface Cursor {
  readonly position: number;
  readonly seqNo: number;
  readonly primaryTerm: number;
}

/** The node that runs a consumer until `expiresAt` (epoch ms), with the claim's own version. */
export interface Claim {
  readonly owner: string;
  readonly expiresAt: number;
  readonly seqNo: number;
  readonly primaryTerm: number;
}

interface EventDocument {
  readonly topic: string;
  readonly event_id: string;
  readonly published_by: string;
  readonly accepted_at: string;
  readonly data: unknown;
}

interface CursorDocument {
  readonly topic: string;
  readonly consumer: string;
  readonly position: number;
  readonly updated_at: string;
}

interface ClaimDocument {
  readonly topic: string;
  readonly consumer: string;
  readonly claimed_by: string;
  readonly claim_expires_at: string;
}

/** Ids are hashed so that long topic, plugin and consumer names stay under the ES id limit. */
const documentId = (...parts: readonly string[]): string =>
  createHash('sha256').update(parts.join('\n')).digest('hex');

/**
 * Claims live next to the cursors but in their own documents, so renewing a claim never bumps the
 * cursor's version and fails a concurrent `saveCursor`.
 */
const claimId = (topic: string, consumer: string): string => documentId('claim', topic, consumer);

const isNotFound = (error: Error): boolean =>
  error instanceof errors.ResponseError && error.statusCode === 404;

const isConflict = (error: Error): boolean =>
  error instanceof errors.ResponseError && error.statusCode === 409;

const isAlreadyExists = (error: Error): boolean =>
  error instanceof errors.ResponseError &&
  error.body?.error?.type === 'resource_already_exists_exception';

/**
 * Reads and writes the events and cursors indices. Events are ordered by `_seq_no`, which is only
 * a total order on a single shard, so the events index is created with one shard.
 */
export class DurableStore {
  constructor(private readonly client: ElasticsearchClient) {}

  public async ensureIndices(): Promise<void> {
    await Promise.all([
      this.createIndex(PUBSUB_EVENTS_INDEX, {
        dynamic: false,
        properties: {
          topic: { type: 'keyword' },
          event_id: { type: 'keyword' },
          published_by: { type: 'keyword' },
          accepted_at: { type: 'date' },
          data: { type: 'object', enabled: false },
        },
      }),
      this.createIndex(PUBSUB_CURSORS_INDEX, {
        dynamic: false,
        properties: {
          topic: { type: 'keyword' },
          consumer: { type: 'keyword' },
          position: { type: 'long' },
          updated_at: { type: 'date' },
        },
      }),
    ]);
  }

  /**
   * Stores the event once per (publishing plugin, topic, id). Publishing the same id again with
   * the same data resolves with the first `acceptedAt`; with different data it throws.
   */
  public async append(event: DurableEventInit): Promise<{ acceptedAt: string }> {
    const id = documentId(event.publishedBy, event.topic, event.id);
    const document: EventDocument = {
      topic: event.topic,
      event_id: event.id,
      published_by: event.publishedBy,
      accepted_at: event.acceptedAt,
      data: JSON.parse(event.serializedData),
    };

    try {
      await this.client.create({ index: PUBSUB_EVENTS_INDEX, id, document });
      return { acceptedAt: event.acceptedAt };
    } catch (error) {
      if (!isConflict(error)) {
        throw error;
      }
    }

    const existing = await this.client.get<EventDocument>({ index: PUBSUB_EVENTS_INDEX, id });
    if (JSON.stringify(existing._source?.data) !== event.serializedData) {
      throw new Error(
        `Pubsub event "${event.id}" was already published on topic "${event.topic}" with different data.`
      );
    }

    return { acceptedAt: existing._source?.accepted_at ?? event.acceptedAt };
  }

  /** Highest `_seq_no` below which every write to the events index is complete. */
  public async readCheckpoint(): Promise<number> {
    const { global_checkpoints: checkpoints } = await this.client.fleet.globalCheckpoints({
      index: PUBSUB_EVENTS_INDEX,
      wait_for_advance: false,
    });

    return checkpoints[0] ?? -1;
  }

  /**
   * Blocks until the checkpoint moves past `known`, or until `timeout` elapses, and returns the
   * latest checkpoint either way.
   */
  public async waitForCheckpoint(
    known: number,
    timeout: estypes.Duration,
    signal?: AbortSignal
  ): Promise<number> {
    const { global_checkpoints: checkpoints } = await this.client.fleet.globalCheckpoints(
      {
        index: PUBSUB_EVENTS_INDEX,
        wait_for_advance: true,
        checkpoints: [known],
        timeout,
      },
      { signal }
    );

    return checkpoints[0] ?? known;
  }

  /**
   * Events of `topic` with a `_seq_no` in `(after, upTo]`, in order. Waits until every write up to
   * `upTo` is searchable, so that none is skipped.
   */
  public async readEvents(
    topic: string,
    after: number,
    upTo: number,
    size: number
  ): Promise<StoredEvent[]> {
    const { hits } = await this.client.fleet.search<EventDocument>({
      index: PUBSUB_EVENTS_INDEX,
      wait_for_checkpoints: [upTo],
      allow_partial_search_results: false,
      seq_no_primary_term: true,
      sort: [{ _seq_no: 'asc' }],
      size,
      query: {
        bool: {
          filter: [{ term: { topic } }, { range: { _seq_no: { gt: after, lte: upTo } } }],
        },
      },
    });

    return hits.hits.map(({ _source, _seq_no }) => ({
      id: _source?.event_id ?? '',
      topic,
      acceptedAt: _source?.accepted_at ?? '',
      data: _source?.data,
      seqNo: _seq_no ?? after,
    }));
  }

  /** Creates the cursor at `position` unless another node already created it. */
  public async ensureCursor(topic: string, consumer: string, position: number): Promise<void> {
    const document: CursorDocument = {
      topic,
      consumer,
      position,
      updated_at: new Date().toISOString(),
    };

    try {
      await this.client.create({
        index: PUBSUB_CURSORS_INDEX,
        id: documentId(topic, consumer),
        document,
        refresh: false,
      });
    } catch (error) {
      if (!isConflict(error)) {
        throw error;
      }
    }
  }

  public async readCursor(topic: string, consumer: string): Promise<Cursor> {
    const { _source, _seq_no, _primary_term } = await this.client.get<CursorDocument>({
      index: PUBSUB_CURSORS_INDEX,
      id: documentId(topic, consumer),
    });

    return {
      position: _source?.position ?? -1,
      seqNo: _seq_no ?? 0,
      primaryTerm: _primary_term ?? 1,
    };
  }

  /** Moves the cursor if nobody else moved it since it was read. Returns false otherwise. */
  public async saveCursor(
    topic: string,
    consumer: string,
    cursor: Cursor,
    position: number
  ): Promise<boolean> {
    const document: CursorDocument = {
      topic,
      consumer,
      position,
      updated_at: new Date().toISOString(),
    };

    try {
      await this.client.index({
        index: PUBSUB_CURSORS_INDEX,
        id: documentId(topic, consumer),
        document,
        if_seq_no: cursor.seqNo,
        if_primary_term: cursor.primaryTerm,
      });
      return true;
    } catch (error) {
      if (isConflict(error)) {
        return false;
      }
      throw error;
    }
  }

  public async readClaim(topic: string, consumer: string): Promise<Claim | undefined> {
    try {
      const { _source, _seq_no, _primary_term } = await this.client.get<ClaimDocument>({
        index: PUBSUB_CURSORS_INDEX,
        id: claimId(topic, consumer),
      });
      return {
        owner: _source?.claimed_by ?? '',
        expiresAt: Date.parse(_source?.claim_expires_at ?? '') || 0,
        seqNo: _seq_no ?? 0,
        primaryTerm: _primary_term ?? 1,
      };
    } catch (error) {
      if (isNotFound(error)) {
        return undefined;
      }
      throw error;
    }
  }

  /**
   * Writes the claim if nobody changed it since `previous` was read (or, without `previous`, if
   * nobody created it). Returns the new claim, or undefined if another node wrote first.
   */
  public async writeClaim(
    topic: string,
    consumer: string,
    owner: string,
    expiresAt: number,
    previous: Claim | undefined
  ): Promise<Claim | undefined> {
    const document: ClaimDocument = {
      topic,
      consumer,
      claimed_by: owner,
      claim_expires_at: new Date(expiresAt).toISOString(),
    };

    try {
      const { _seq_no, _primary_term } = await this.client.index({
        index: PUBSUB_CURSORS_INDEX,
        id: claimId(topic, consumer),
        document,
        ...(previous
          ? { if_seq_no: previous.seqNo, if_primary_term: previous.primaryTerm }
          : { op_type: 'create' as const }),
      });
      return { owner, expiresAt, seqNo: _seq_no ?? 0, primaryTerm: _primary_term ?? 1 };
    } catch (error) {
      if (isConflict(error)) {
        return undefined;
      }
      throw error;
    }
  }

  /** Deletes the claim unless another node changed it since. */
  public async releaseClaim(topic: string, consumer: string, claim: Claim): Promise<void> {
    try {
      await this.client.delete({
        index: PUBSUB_CURSORS_INDEX,
        id: claimId(topic, consumer),
        if_seq_no: claim.seqNo,
        if_primary_term: claim.primaryTerm,
      });
    } catch (error) {
      if (!isConflict(error) && !isNotFound(error)) {
        throw error;
      }
    }
  }

  /** Serverless may not accept shard settings; the index then gets its defaults. */
  private async createIndex(index: string, mappings: estypes.MappingTypeMapping): Promise<void> {
    const create = (settings?: estypes.IndicesIndexSettings) =>
      this.client.indices.create({ index, mappings, settings });

    try {
      await create({ number_of_shards: 1, auto_expand_replicas: '0-1', hidden: true });
    } catch (error) {
      if (isAlreadyExists(error)) {
        return;
      }
      await create({ hidden: true }).catch((retryError: Error) => {
        if (!isAlreadyExists(retryError)) {
          throw retryError;
        }
      });
    }
  }
}

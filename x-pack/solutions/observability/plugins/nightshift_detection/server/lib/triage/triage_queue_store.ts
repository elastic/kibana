/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { DetectionSignal } from '../../../common/detection_signal';
import { MINUTE_MS } from '../../../common/time';
import { StateConflictError } from '../errors/state_conflict_error';

type ReadingStatus<Decision extends object> =
  | { phase: 'pending'; retries: number; last_deferred_run_id?: string }
  | { phase: 'decided'; decision: Decision };
type ReadingAction<Decision extends object> =
  | { type: 'defer'; runId: string }
  | { type: 'decide'; decision: Decision }
  | { type: 'publish' };

interface Receipt {
  space_id: string;
  status: { phase: 'published' };
}

interface ReadingRecord<Decision extends object> {
  space_id: string;
  bucket_minute: number;
  signal: DetectionSignal;
  status: ReadingStatus<Decision>;
}

interface ReadyReading<Decision extends object> {
  reading: ReadingRecord<Decision>;
  seqNo: number;
  primaryTerm: number;
}

const STATE_INDEX = '.nightshift-detection_engine-state';

/** Identifies one reading independently of the tick that produced it. */
const readingDocumentId = ({
  space_id: spaceId,
  group_hash: groupHash,
  data: { bucket_start: bucketStart },
}: DetectionSignal): string => JSON.stringify(['reading', spaceId, groupHash, bucketStart]);

const isConflict = (error: Error): boolean =>
  error instanceof errors.ResponseError && error.statusCode === 409;

/** Queues signals for triage and saves decisions for recovery until publication. */
export class TriageQueueStore<Decision extends object> {
  private initialization?: Promise<void>;

  constructor(
    private readonly client: ElasticsearchClient,
    private readonly spaceId: string
  ) {}

  /** Queues a reading once. A regenerated window keeps the earliest durable copy and its outcome. */
  public async enqueue(signal: DetectionSignal): Promise<string> {
    if (signal.space_id !== this.spaceId) throw new Error('Reading belongs to another space');
    await this.initialize();
    const id = readingDocumentId(signal);
    const document: ReadingRecord<Decision> = {
      space_id: signal.space_id,
      bucket_minute: Math.floor(signal.data.bucket_start / MINUTE_MS) * MINUTE_MS,
      signal,
      status: { phase: 'pending', retries: 0 },
    };
    try {
      await this.client.create({ index: STATE_INDEX, id, document });
    } catch (error) {
      if (!(error instanceof Error && isConflict(error))) {
        throw error;
      }
    }
    return id;
  }

  /** Makes a completed batch of enqueues visible to the queue search. */
  public async refreshReady(): Promise<void> {
    await this.client.indices.refresh({ index: STATE_INDEX, ignore_unavailable: true });
  }

  /** Returns realtime state for a page of queue hits. A short page may still have a cursor. */
  public async readReady({
    limit,
    after,
  }: {
    limit: number;
    after?: Array<string | number | boolean | null>;
  }): Promise<{
    readings: Array<ReadyReading<Decision>>;
    after?: Array<string | number | boolean | null>;
  }> {
    const { hits } = await this.client.search({
      index: STATE_INDEX,
      ignore_unavailable: true,
      allow_partial_search_results: false,
      size: limit,
      _source: false,
      search_after: after,
      sort: [
        { bucket_minute: 'asc' },
        { 'signal.data.importance': 'desc' },
        { 'signal.data.bucket_start': 'asc' },
        { 'signal.group_hash': 'asc' },
      ],
      query: {
        bool: {
          filter: [
            { term: { space_id: this.spaceId } },
            { terms: { 'status.phase': ['pending', 'decided'] } },
          ],
        },
      },
    });
    const ids = hits.hits.map(({ _id: id }) => {
      if (!id) throw new Error('Missing detection reading ID in state index');
      return id;
    });
    if (ids.length === 0) return { readings: [] };

    const { docs } = await this.client.mget<ReadingRecord<Decision> | Receipt>({
      index: STATE_INDEX,
      ids,
      realtime: true,
    });
    const readings = docs.flatMap((doc) => {
      if ('error' in doc) {
        throw new Error(`Could not read detection reading [${doc._id}]: ${doc.error.reason}`);
      }
      if (!doc.found) return [];
      const { _source: reading, _seq_no: seqNo, _primary_term: primaryTerm } = doc;
      if (!reading) throw new Error(`Incomplete detection reading [${doc._id}]`);
      if (reading.space_id !== this.spaceId || reading.status.phase === 'published') return [];
      if (!('signal' in reading)) throw new Error(`Missing signal [${doc._id}]`);
      if (
        seqNo === undefined ||
        primaryTerm === undefined ||
        readingDocumentId(reading.signal) !== doc._id
      ) {
        throw new Error(`Invalid detection reading [${doc._id}]`);
      }
      return [{ reading, seqNo, primaryTerm }];
    });
    return { readings, after: ids.length === limit ? hits.hits.at(-1)?.sort : undefined };
  }

  /** Commits a transition only if the reading has not changed since it was fetched. */
  public async transition(
    { reading, seqNo, primaryTerm }: ReadyReading<Decision>,
    action: ReadingAction<Decision>
  ): Promise<void> {
    if (reading.space_id !== this.spaceId || reading.signal.space_id !== this.spaceId) {
      throw new Error('Reading belongs to another space');
    }
    const id = readingDocumentId(reading.signal);
    const { status } = reading;
    let document: ReadingRecord<Decision> | Receipt;
    if (status.phase === 'decided' && action.type === 'publish') {
      document = { space_id: this.spaceId, status: { phase: 'published' } };
    } else if (status.phase === 'pending' && action.type === 'decide') {
      document = { ...reading, status: { phase: 'decided', decision: action.decision } };
    } else if (status.phase === 'pending' && action.type === 'defer') {
      if (status.last_deferred_run_id === action.runId) return;
      document = {
        ...reading,
        status: {
          phase: 'pending',
          retries: status.retries + 1,
          last_deferred_run_id: action.runId,
        },
      };
    } else {
      throw new StateConflictError(id);
    }
    try {
      await this.client.index({
        index: STATE_INDEX,
        id,
        document,
        if_seq_no: seqNo,
        if_primary_term: primaryTerm,
      });
    } catch (error) {
      if (error instanceof Error && isConflict(error)) {
        throw new StateConflictError(id);
      }
      throw error;
    }
  }

  private initialize(): Promise<void> {
    this.initialization ??= this.createIndex().catch((error) => {
      this.initialization = undefined;
      throw error;
    });
    return this.initialization;
  }

  private async createIndex(): Promise<void> {
    try {
      await this.client.indices.create({
        index: STATE_INDEX,
        settings: { hidden: true },
        mappings: {
          dynamic: false,
          properties: {
            space_id: { type: 'keyword' },
            bucket_minute: { type: 'long' },
            status: { properties: { phase: { type: 'keyword' } } },
            signal: {
              properties: {
                group_hash: { type: 'keyword' },
                data: {
                  properties: {
                    bucket_start: { type: 'long' },
                    importance: { type: 'double' },
                  },
                },
              },
            },
          },
        },
      });
    } catch (error) {
      if (
        !(
          error instanceof errors.ResponseError &&
          error.body?.error?.type === 'resource_already_exists_exception'
        )
      ) {
        throw error;
      }
    }
  }
}

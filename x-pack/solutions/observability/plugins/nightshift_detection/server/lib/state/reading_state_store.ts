/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { DetectionSignal } from '../../../common/detection_signal';
import { DAY_MS, MINUTE_MS } from '../../../common/time';
import { StateConflictError } from '../errors/state_conflict_error';

type ReadingStatus<Decision extends object> =
  | { phase: 'pending'; retries: number; last_deferred_run_id?: string }
  | { phase: 'decided'; decision: Decision }
  | { phase: 'published'; decision: Decision; published_at: number };

type ReadingAction<Decision extends object> =
  | { type: 'defer' }
  | { type: 'decide'; decision: Decision }
  | { type: 'publish' };

interface ReadingRecord<Decision extends object> {
  space_id: string;
  bucket_minute: number;
  signal: DetectionSignal;
  status: ReadingStatus<Decision>;
  transition?: string;
}

interface Version {
  if_seq_no: number;
  if_primary_term: number;
}

interface Stored<Document> {
  document: Document;
  version: Version;
}

interface AcceptedTransition<Decision extends object> {
  id: string;
  readingId: string;
  version: Version;
  status: ReadingStatus<Decision>;
}

interface SpaceRecord<Decision extends object> {
  owner: string;
  expires_at: number;
  accepted?: AcceptedTransition<Decision>;
  judge_reading_id?: string;
}

export interface ReadingLease {
  spaceId: string;
  /** Unique to one tick, including across nodes and restarts. */
  runId: string;
}

const STATE_INDEX = '.nightshift-detection_engine-state';
const PRUNE_BATCH_SIZE = 500;
const ACTIVE_LEASE_SCRIPT = `
  if (ctx._source.owner != params.owner || ctx._source.expires_at <= ctx._now) {
    ctx.op = 'noop';
  } else {
    ctx._source.clear();
    ctx._source.putAll(params.document);
  }
`;

const spaceDocumentId = (spaceId: string) => JSON.stringify(['space', spaceId]);

/** Identifies one reading independently of the tick that produced it. */
export const readingDocumentId = ({
  space_id: spaceId,
  group_hash: groupHash,
  data: { bucket_start: bucketStart },
}: DetectionSignal): string => JSON.stringify(['reading', spaceId, groupHash, bucketStart]);

const isConflict = (error: Error): boolean =>
  error instanceof errors.ResponseError && error.statusCode === 409;

function getNextStatus<Decision extends object>(
  id: string,
  status: ReadingStatus<Decision>,
  action: ReadingAction<Decision>,
  now: number,
  runId: string
): ReadingStatus<Decision> {
  if (status.phase === 'pending') {
    if (action.type === 'defer') {
      return { phase: 'pending', retries: status.retries + 1, last_deferred_run_id: runId };
    }
    if (action.type === 'decide') return { phase: 'decided', decision: action.decision };
  }
  if (status.phase === 'decided' && action.type === 'publish') {
    return { phase: 'published', decision: status.decision, published_at: now };
  }
  throw new StateConflictError(id);
}

/** Stores pending readings and serializes accepted decisions with the per-space lease. */
export class ReadingStateStore<Decision extends object> {
  private initialization?: Promise<void>;

  constructor(
    private readonly client: ElasticsearchClient,
    private readonly now: () => number = Date.now
  ) {}

  /** Acquires an empty or expired lease, keeping any work the previous run already accepted. */
  public async acquire(lease: ReadingLease, ttlMs: number): Promise<boolean> {
    await this.initialize();
    const id = spaceDocumentId(lease.spaceId);
    const current = await this.get<SpaceRecord<Decision>>(id);
    const now = this.now();
    if (current && current.document.expires_at > now) {
      return false;
    }

    const document: SpaceRecord<Decision> = {
      owner: lease.runId,
      expires_at: now + ttlMs,
      accepted: current?.document.accepted,
    };
    try {
      if (current) {
        await this.replace(id, current.version, document);
      } else {
        await this.client.create({ index: STATE_INDEX, id, document });
      }
      return true;
    } catch (error) {
      if (error instanceof StateConflictError || (error instanceof Error && isConflict(error))) {
        return false;
      }
      throw error;
    }
  }

  /** Renews the lease only while this tick still owns it. */
  public async renew(lease: ReadingLease, ttlMs: number): Promise<void> {
    const current = await this.getLease(lease);
    await this.replaceLease(lease, current.version, {
      ...current.document,
      expires_at: this.now() + ttlMs,
    });
  }

  /** Releases a live lease without discarding accepted work. */
  public async release(lease: ReadingLease): Promise<void> {
    const current = await this.getLease(lease);
    await this.replaceLease(lease, current.version, {
      ...current.document,
      expires_at: this.now(),
    });
  }

  /** Queues a reading once. A regenerated window keeps the earliest durable copy and its outcome. */
  public async enqueue(signal: DetectionSignal): Promise<string> {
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
    spaceId,
    limit,
    after,
    phase,
  }: {
    spaceId: string;
    limit: number;
    after?: Array<string | number | boolean | null>;
    phase?: 'pending' | 'decided';
  }): Promise<{
    readings: Array<{ id: string; reading: ReadingRecord<Decision> }>;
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
            { term: { space_id: spaceId } },
            { terms: { 'status.phase': phase ? [phase] : ['pending', 'decided'] } },
          ],
        },
      },
    });
    const ids = hits.hits.map(({ _id: id }) => {
      if (!id) throw new Error('Missing detection reading ID in state index');
      return id;
    });
    if (ids.length === 0) return { readings: [] };

    const { docs } = await this.client.mget<ReadingRecord<Decision>>({
      index: STATE_INDEX,
      ids,
      realtime: true,
    });
    const readings = docs.flatMap((doc) => {
      if ('error' in doc) {
        throw new Error(`Could not read detection reading [${doc._id}]: ${doc.error.reason}`);
      }
      if (!doc.found) return [];
      const { _source: reading } = doc;
      if (!reading) throw new Error(`Incomplete detection reading [${doc._id}]`);
      const status = reading.status.phase;
      return reading.space_id === spaceId && (phase ? status === phase : status !== 'published')
        ? [{ id: doc._id, reading }]
        : [];
    });
    return { readings, after: ids.length === limit ? hits.hits.at(-1)?.sort : undefined };
  }

  /** Prunes day-old publications behind both the generator checkpoint and the replay window. */
  public async prunePublished({
    lease,
    strategyId,
    processedUntil,
    replayFrom,
  }: {
    lease: ReadingLease;
    strategyId: string;
    processedUntil: number;
    replayFrom: number;
  }): Promise<number> {
    const { spaceId } = lease;
    const current = await this.getLease(lease);
    if (current.document.accepted) throw new StateConflictError(spaceDocumentId(spaceId));

    const result = await this.client.deleteByQuery({
      index: STATE_INDEX,
      ignore_unavailable: true,
      conflicts: 'proceed',
      max_docs: PRUNE_BATCH_SIZE,
      query: {
        bool: {
          filter: [
            { term: { space_id: spaceId } },
            { term: { 'signal.data.strategy': strategyId } },
            { term: { 'status.phase': 'published' } },
            { range: { 'status.published_at': { lte: this.now() - DAY_MS } } },
            { range: { 'signal.data.bucket_end': { lte: Math.min(processedUntil, replayFrom) } } },
          ],
        },
      },
    });
    if (result.timed_out || result.failures?.length) {
      throw new Error(`Could not finish pruning detection readings in space [${spaceId}]`);
    }
    return result.deleted ?? 0;
  }

  /** Reads one exact, space-scoped reading without relying on search visibility. */
  public async readReading(
    spaceId: string,
    id: string
  ): Promise<ReadingRecord<Decision> | undefined> {
    const reading = await this.get<ReadingRecord<Decision>>(id);
    return reading?.document.space_id === spaceId ? reading.document : undefined;
  }

  /** Reserves judge dispatch for a pending reading under the current space lease. */
  public async reserveJudge(lease: ReadingLease, readingId: string): Promise<void> {
    const current = await this.getLease(lease);
    const reading = await this.readReading(lease.spaceId, readingId);
    if (current.document.accepted || reading?.status.phase !== 'pending') {
      throw new StateConflictError(readingId);
    }
    await this.replaceLease(lease, current.version, {
      ...current.document,
      judge_reading_id: readingId,
    });
  }

  /** Accepts a single state transition with the same conditional write that guards lease ownership. */
  public async accept(
    lease: ReadingLease,
    readingId: string,
    action: ReadingAction<Decision>
  ): Promise<void> {
    const current = await this.getLease(lease);
    if (current.document.accepted) {
      throw new StateConflictError(spaceDocumentId(lease.spaceId));
    }
    const reading = await this.get<ReadingRecord<Decision>>(readingId);
    if (!reading || reading.document.space_id !== lease.spaceId) {
      throw new Error(`Reading [${readingId}] is unavailable in space [${lease.spaceId}]`);
    }
    if (
      action.type === 'defer' &&
      reading.document.status.phase === 'pending' &&
      reading.document.status.last_deferred_run_id === lease.runId
    ) {
      return;
    }
    const status = getNextStatus(
      readingId,
      reading.document.status,
      action,
      this.now(),
      lease.runId
    );
    await this.replaceLease(lease, current.version, {
      ...current.document,
      accepted: {
        id: JSON.stringify([lease.runId, current.version.if_seq_no]),
        readingId,
        version: reading.version,
        status,
      },
    });
  }

  /** Copies an accepted transition to its reading. A new holder can finish the same transition. */
  public async finishAccepted(lease: ReadingLease): Promise<void> {
    const current = await this.getLease(lease);
    const { accepted } = current.document;
    if (!accepted) {
      return;
    }

    const reading = await this.get<ReadingRecord<Decision>>(accepted.readingId);
    if (!reading) {
      throw new Error(`Accepted reading [${accepted.readingId}] is missing`);
    }
    if (reading.document.transition !== accepted.id) {
      await this.replace(accepted.readingId, accepted.version, {
        ...reading.document,
        status: accepted.status,
        transition: accepted.id,
      });
    }
    await this.replaceLease(lease, current.version, {
      owner: current.document.owner,
      expires_at: current.document.expires_at,
    });
  }

  private async getLease(lease: ReadingLease): Promise<Stored<SpaceRecord<Decision>>> {
    const id = spaceDocumentId(lease.spaceId);
    const current = await this.get<SpaceRecord<Decision>>(id);
    if (
      !current ||
      current.document.owner !== lease.runId ||
      current.document.expires_at <= this.now()
    ) {
      throw new StateConflictError(id);
    }
    return current;
  }

  private async get<Document extends object>(id: string): Promise<Stored<Document> | undefined> {
    try {
      const {
        _source: document,
        _seq_no: seqNo,
        _primary_term: primaryTerm,
      } = await this.client.get<Document>({ index: STATE_INDEX, id });
      if (!document || seqNo === undefined || primaryTerm === undefined) {
        throw new Error(`Incomplete state document [${id}]`);
      }
      return { document, version: { if_seq_no: seqNo, if_primary_term: primaryTerm } };
    } catch (error) {
      if (error instanceof errors.ResponseError && error.statusCode === 404) {
        return undefined;
      }
      throw error;
    }
  }

  private async replace<Document extends object>(
    id: string,
    version: Version,
    document: Document
  ): Promise<void> {
    try {
      await this.client.index({ index: STATE_INDEX, id, document, ...version });
    } catch (error) {
      if (error instanceof Error && isConflict(error)) {
        throw new StateConflictError(id);
      }
      throw error;
    }
  }

  private async replaceLease(
    lease: ReadingLease,
    version: Version,
    document: SpaceRecord<Decision>
  ): Promise<void> {
    const id = spaceDocumentId(lease.spaceId);
    try {
      const { result } = await this.client.update({
        index: STATE_INDEX,
        id,
        ...version,
        script: {
          lang: 'painless',
          source: ACTIVE_LEASE_SCRIPT,
          params: { owner: lease.runId, document },
        },
      });
      if (result === 'noop') throw new StateConflictError(id);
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
            status: {
              properties: { phase: { type: 'keyword' }, published_at: { type: 'long' } },
            },
            signal: {
              properties: {
                group_hash: { type: 'keyword' },
                data: {
                  properties: {
                    bucket_start: { type: 'long' },
                    bucket_end: { type: 'long' },
                    importance: { type: 'double' },
                    strategy: { type: 'keyword' },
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

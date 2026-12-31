/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { createToken } from '@kbn/core-di';
import type { DataStreamsStart } from '@kbn/core-data-streams-server';
import { withTimeout } from '@kbn/std';
import type { DetectionSignal } from '../../../common/detection_signal';
import type { SignalTriage } from '../../../common/signal_triage';
import { MINUTE_MS } from '../../../common/time';
import { StateConflictError } from '../errors/state_conflict_error';
import type { StoredEvent } from '../events/event_store';
import { triageQueueDataStream, type TriageQueueMappings } from './triage_queue_data_stream';

export interface TriagePublication {
  triage?: SignalTriage;
  event?: StoredEvent['event'];
  version?: StoredEvent['version'];
}

/** A ledger of readings awaiting triage and their saved decisions, not event storage. */
export type TriageQueue = TriageQueueStore<TriagePublication>;
export const TriageQueue = createToken<TriageQueue>('nightshiftDetection.TriageQueue');

type TriageQueueStatus<Decision extends object> =
  | { phase: 'pending'; last_deferred_run_id?: string }
  | { phase: 'decided'; decision: Decision }
  | { phase: 'published' };

type TriageQueueAction<Decision extends object> =
  | { type: 'defer'; runId: string }
  | { type: 'decide'; decision: Decision }
  | { type: 'publish' };

interface TriageQueueEntry<Decision extends object> {
  '@timestamp': string;
  queue_id: string;
  bucket_minute: number;
  bucket_start: number;
  importance: number;
  phase_order: number;
  retries: number;
  revision_id: string;
  signal: DetectionSignal;
  status: TriageQueueStatus<Decision>;
}

type QueueCursor = Array<string | number | boolean | null>;

const PHASE_ORDER = { pending: 0, decided: 1, published: 2 } as const;
const SETUP_TIMEOUT_MS = 10_000;

const getQueueId = (groupHash: string, bucketStart: number): string =>
  JSON.stringify([groupHash, bucketStart]);

/** Appends space-scoped revisions for the triage queue. */
export class TriageQueueStore<Decision extends object> {
  constructor(
    private readonly dataStreams: Pick<DataStreamsStart, 'initializeClient'>,
    private readonly spaceId: string
  ) {}

  /** On a duplicate enqueue in the same backing index, keeps the reading already queued. */
  public async enqueue(signal: DetectionSignal): Promise<string> {
    return this.append({ signal, status: { phase: 'pending' }, retries: 0 });
  }

  public async enqueueMany(signals: DetectionSignal[]): Promise<void> {
    if (signals.length === 0) {
      return;
    }
    const documents = signals.map((signal) =>
      this.toDocument({ signal, status: { phase: 'pending' }, retries: 0 })
    );
    const client = await this.client();
    const { items } = await client.create({ space: this.spaceId, refresh: 'wait_for', documents });
    for (const { create } of items) {
      if (create?.error && create.status !== 409) {
        throw new Error(create.error.reason ?? 'Triage queue enqueue failed');
      }
    }
  }

  /** Supplies the immutable reading to verify a triager case before it is published. */
  public async readSignal(
    groupHash: string,
    bucketStart: number
  ): Promise<DetectionSignal | undefined> {
    const client = await this.client();
    const { hits, timed_out: timedOut } = await client.search({
      space: this.spaceId,
      ignore_unavailable: true,
      allow_partial_search_results: false,
      size: 1,
      query: { term: { queue_id: getQueueId(groupHash, bucketStart) } },
      sort: [
        { phase_order: 'desc' },
        { retries: 'desc' },
        { '@timestamp': 'asc' },
        { revision_id: 'asc' },
      ],
    });
    if (timedOut) {
      throw new Error('Triage queue reading search timed out');
    }
    const signal = hits.hits[0]?._source?.signal;
    if (signal && signal.space_id !== this.spaceId) {
      throw new Error('Triage reading belongs to another space');
    }
    return signal;
  }

  /** Pages by priority. A replay with changed priority can surface the same queue ID again. */
  public async readReady({
    limit,
    after,
    phase,
    addedSince,
  }: {
    limit: number;
    after?: QueueCursor;
    phase?: 'pending' | 'decided';
    addedSince?: number;
  }): Promise<{
    entries: Array<TriageQueueEntry<Decision>>;
    after?: QueueCursor;
  }> {
    const client = await this.client();
    const filters = [
      ...(phase ? [{ term: { phase_order: PHASE_ORDER[phase] } }] : []),
      ...(addedSince !== undefined
        ? [{ range: { '@timestamp': { gte: addedSince, format: 'epoch_millis' } } }]
        : []),
    ];
    const page = await client.search({
      space: this.spaceId,
      ignore_unavailable: true,
      allow_partial_search_results: false,
      size: limit,
      ...(filters.length > 0 && { query: { bool: { filter: filters } } }),
      search_after: after,
      // Revisions with the same priority share a cursor, even after the first revision expires.
      _source: ['queue_id'],
      sort: [
        { bucket_minute: 'asc' },
        { importance: 'desc' },
        { bucket_start: 'asc' },
        { queue_id: 'asc' },
      ],
    });
    if (page.timed_out) throw new Error('Triage queue search timed out');
    const hits = page.hits.hits;
    const ids = new Set(
      hits.map(({ _source: entry }) => {
        if (!entry?.queue_id) throw new Error('Missing triage queue ID');
        return entry.queue_id;
      })
    );
    if (!ids.size) return { entries: [] };
    const latest = await client.search({
      space: this.spaceId,
      allow_partial_search_results: false,
      size: ids.size,
      query: { terms: { queue_id: [...ids] } },
      collapse: { field: 'queue_id' },
      // A late replay must never outrank a decision or a publication.
      sort: [
        { phase_order: 'desc' },
        { retries: 'desc' },
        { '@timestamp': 'asc' },
        { revision_id: 'asc' },
      ],
    });
    if (latest.timed_out) throw new Error('Triage queue revision search timed out');
    const byId = new Map(
      latest.hits.hits.map(({ _source: entry }) => {
        if (!entry || entry.signal.space_id !== this.spaceId) {
          throw new Error('Invalid triage queue entry');
        }
        return [entry.queue_id, entry] as const;
      })
    );
    const entries = [...ids].flatMap((id) => {
      const entry = byId.get(id);
      return entry && entry.status.phase !== 'published' && (!phase || entry.status.phase === phase)
        ? [entry]
        : [];
    });
    return { entries, after: hits.length === limit ? hits.at(-1)?.sort : undefined };
  }

  /** Throws StateConflictError when the transition is invalid or a competing revision wins. */
  public async transition(
    entry: TriageQueueEntry<Decision>,
    action: TriageQueueAction<Decision>,
    { refresh = 'wait_for' }: { refresh?: boolean | 'wait_for' } = {}
  ): Promise<void> {
    const { signal, status, retries } = entry;
    if (signal.space_id !== this.spaceId) throw new Error('Signal belongs to another space');
    if (status.phase === 'pending' && action.type === 'defer') {
      if (status.last_deferred_run_id === action.runId) return;
      await this.append(
        {
          signal,
          status: { phase: 'pending', last_deferred_run_id: action.runId },
          retries: retries + 1,
        },
        refresh
      );
    } else if (status.phase === 'pending' && action.type === 'decide') {
      await this.append(
        {
          signal,
          status: { phase: 'decided', decision: action.decision },
          retries,
        },
        refresh
      );
    } else if (status.phase === 'decided' && action.type === 'publish') {
      await this.append({ signal, status: { phase: 'published' }, retries }, refresh);
    } else {
      throw new StateConflictError(entry.queue_id);
    }
  }

  private async client() {
    const setup = await withTimeout({
      promise: this.dataStreams.initializeClient<TriageQueueMappings, TriageQueueEntry<Decision>>(
        triageQueueDataStream.name
      ),
      timeoutMs: SETUP_TIMEOUT_MS,
    });
    if (setup.timedout) throw new Error('Triage queue setup timed out');
    return setup.value;
  }

  private toDocument({
    signal,
    status,
    retries,
  }: {
    signal: DetectionSignal;
    status: TriageQueueStatus<Decision>;
    retries: number;
  }): TriageQueueEntry<Decision> & { _id: string } {
    if (signal.space_id !== this.spaceId) throw new Error('Signal belongs to another space');

    const { bucket_start: bucketStart, importance } = signal.data;
    const queueId = getQueueId(signal.group_hash, bucketStart);
    const documentId = createHash('sha256')
      .update(JSON.stringify([queueId, status.phase, status.phase === 'pending' ? retries : 0]))
      .digest('hex');
    const revisionId = createHash('sha256')
      .update(JSON.stringify([signal, status]))
      .digest('hex');
    return {
      _id: documentId,
      revision_id: revisionId,
      '@timestamp': new Date().toISOString(),
      queue_id: queueId,
      bucket_minute: Math.floor(bucketStart / MINUTE_MS) * MINUTE_MS,
      bucket_start: bucketStart,
      importance,
      phase_order: PHASE_ORDER[status.phase],
      retries,
      signal,
      status,
    };
  }

  private async append(
    entry: Pick<TriageQueueEntry<Decision>, 'signal' | 'status' | 'retries'>,
    refresh: boolean | 'wait_for' = 'wait_for'
  ): Promise<string> {
    const document = this.toDocument(entry);
    const { queue_id: queueId, revision_id: revisionId, status, retries } = document;
    const client = await this.client();
    const { errors, items } = await client.create({
      space: this.spaceId,
      refresh,
      documents: [document],
    });
    if (errors) {
      const result = items[0]?.create;
      if (result?.status !== 409) {
        throw new Error(result?.error?.reason ?? 'Triage queue write failed');
      }
      if (status.phase === 'published' || (status.phase === 'pending' && retries === 0)) {
        return queueId;
      }

      const { _id: scopedId, _index: backingIndex } = result;
      if (!scopedId || !backingIndex) throw new StateConflictError(queueId);

      // After rollover the same ID can exist in several backing indices.
      const existing = await client.search({
        space: this.spaceId,
        allow_partial_search_results: false,
        size: 1,
        _source: ['revision_id'],
        query: {
          bool: { filter: [{ ids: { values: [scopedId] } }, { term: { _index: backingIndex } }] },
        },
      });
      // No retry here: the caller owns the policy and must not wait while it holds the space lock.
      const stored = existing.hits.hits[0]?._source?.revision_id;
      if (existing.timed_out || stored === undefined) {
        throw new StateConflictError(queueId, 'not_visible');
      }
      if (stored !== revisionId) {
        throw new StateConflictError(queueId, 'revision_mismatch');
      }
    }
    return queueId;
  }
}

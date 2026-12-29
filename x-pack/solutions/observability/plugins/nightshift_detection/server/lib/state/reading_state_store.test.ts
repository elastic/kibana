/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { DETECTION_SIGNAL_SOURCE } from '../../../common/constants';
import type { DetectionSignal } from '../../../common/detection_signal';
import { ReadingStateStore } from './reading_state_store';

const signal: DetectionSignal = {
  space_id: 'default',
  group_hash: 'series',
  source: DETECTION_SIGNAL_SOURCE,
  scheduled_timestamp: '2026-01-01T00:01:00Z',
  type: 'signal',
  status: 'breached',
  data: {
    strategy: 'test',
    strategy_version: 1,
    fingerprint: 'checkout',
    entity: { type: 'service', name: 'checkout' },
    bucket_start: 0,
    bucket_end: 60_000,
    value: 4.2,
    unit: 'percent',
    title: 'Errors up',
    description: 'More errors than usual',
    importance: 60,
    evidence_esql: 'FROM logs-*',
    role: 'primary',
    compare_with_normal: true,
    details: {},
  },
};

const decision = { outcome: 'new_event', eventId: 'event-1' };

const responseError = (statusCode: number) =>
  new errors.ResponseError({ statusCode, body: {}, meta: {} as never, headers: {}, warnings: [] });

function setup() {
  const client = elasticsearchServiceMock.createElasticsearchClient();
  const documents = new Map<string, { source: object; seqNo: number }>();
  const store = new ReadingStateStore<typeof decision>(client, 'default');
  const getDocument = async (id: string) => {
    const index = 'state';
    const stored = documents.get(id);
    if (!stored) throw responseError(404);
    return {
      _id: id,
      _index: index,
      _source: stored.source,
      _primary_term: 1,
      _seq_no: stored.seqNo,
      found: true,
    };
  };

  client.create.mockImplementation(async ({ id, index, document }) => {
    if (documents.has(id)) throw responseError(409);
    if (!document) throw new Error('Missing document');
    documents.set(id, { source: document, seqNo: 0 });
    return {
      _id: id,
      _index: index,
      _primary_term: 1,
      _seq_no: 0,
      _shards: { total: 1, successful: 1, failed: 0 },
      _version: 1,
      result: 'created',
    };
  });
  const replaceDocument = async ({
    id,
    index,
    document,
    if_seq_no: seqNo,
    if_primary_term: primaryTerm,
  }: Parameters<typeof client.index>[0]) => {
    if (!id || !document || seqNo === undefined || primaryTerm !== 1)
      throw new Error('Expected a conditional update');
    if (documents.get(id)?.seqNo !== seqNo) throw responseError(409);
    documents.set(id, { source: document, seqNo: seqNo + 1 });
    return {
      _id: id,
      _index: index,
      _primary_term: 1,
      _seq_no: seqNo + 1,
      _shards: { total: 1, successful: 1, failed: 0 },
      _version: seqNo + 2,
      result: 'updated' as const,
    };
  };
  client.index.mockImplementation(replaceDocument);
  const cursor = [0, signal.data.importance, signal.data.bucket_start, signal.group_hash];
  const page = async (id: string) => {
    client.search.mockResolvedValue({
      hits: { hits: [{ _index: 'state', _id: id, sort: cursor }] },
      _shards: { successful: 1, failed: 0, total: 1 },
      timed_out: false,
      took: 0,
    });
    client.mget.mockResolvedValue({ docs: [await getDocument(id)] });
    return store.readReady({ limit: 1 });
  };
  const read = async (id: string) => {
    const { readings } = await page(id);
    expect(readings).toHaveLength(1);
    return readings[0];
  };
  return { client, store, read, page, cursor, documents };
}

describe(ReadingStateStore, () => {
  it('distinguishes buckets and recovers a decision after replay', async () => {
    const { store, read } = setup();
    const id = await store.enqueue(signal);
    expect(await store.enqueue({ ...signal, data: { ...signal.data, bucket_start: 1 } })).not.toBe(
      id
    );
    await store.transition(await read(id), { type: 'decide', decision });
    expect(await store.enqueue({ ...signal, data: { ...signal.data, value: 99 } })).toBe(id);
    expect((await read(id)).reading).toMatchObject({
      signal,
      status: { phase: 'decided', decision },
    });
  });

  it('rejects a stale decision and preserves the winner', async () => {
    const { store, read } = setup();
    const id = await store.enqueue(signal);
    const stale = await read(id);
    await store.transition(await read(id), { type: 'decide', decision });
    await expect(
      store.transition(stale, { type: 'decide', decision: { ...decision, eventId: 'other' } })
    ).rejects.toMatchObject({ name: 'StateConflictError' });
    const saved = await read(id);
    expect(saved.reading.status).toEqual({ phase: 'decided', decision });
    await expect(store.transition(saved, { type: 'decide', decision })).rejects.toMatchObject({
      name: 'StateConflictError',
    });
  });

  it('keeps only a receipt on publication and skips stale hits without losing the cursor', async () => {
    const { store, read, page, documents, cursor } = setup();
    const id = await store.enqueue(signal);
    const pending = await read(id);
    await expect(store.transition(pending, { type: 'publish' })).rejects.toMatchObject({
      name: 'StateConflictError',
    });
    await store.transition(pending, { type: 'decide', decision });
    await store.transition(await read(id), { type: 'publish' });
    await store.enqueue(signal);
    expect(documents.get(id)?.source).toEqual({
      space_id: 'default',
      status: { phase: 'published' },
    });
    await expect(page(id)).resolves.toEqual({ readings: [], after: cursor });
  });

  it('isolates identical readings across spaces', async () => {
    const { client, store, read, page } = setup();
    const other = new ReadingStateStore<typeof decision>(client, 'other');
    await expect(other.enqueue(signal)).rejects.toThrow('another space');
    const id = await store.enqueue(signal);
    const otherId = await other.enqueue({ ...signal, space_id: 'other' });
    expect(otherId).not.toBe(id);
    await expect(other.transition(await read(id), { type: 'decide', decision })).rejects.toThrow(
      'another space'
    );
    expect((await page(otherId)).readings).toEqual([]);
    expect(client.search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: { bool: { filter: expect.arrayContaining([{ term: { space_id: 'default' } }]) } },
      })
    );
  });

  it('counts each tick only once when an overflow deferral is retried', async () => {
    const { store, read } = setup();
    const id = await store.enqueue(signal);
    for (const runId of ['first', 'first', 'second']) {
      await store.transition(await read(id), { type: 'defer', runId });
    }
    expect((await read(id)).reading.status).toEqual({
      phase: 'pending',
      retries: 2,
      last_deferred_run_id: 'second',
    });
  });
});

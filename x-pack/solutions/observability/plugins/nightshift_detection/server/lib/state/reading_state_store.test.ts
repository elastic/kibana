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

const first = { spaceId: 'default', runId: 'first' };
const second = { spaceId: 'default', runId: 'second' };
const decision = { outcome: 'new_event', eventId: 'event-1' };

const responseError = (statusCode: number) =>
  new errors.ResponseError({ statusCode, body: {}, meta: {} as never, headers: {}, warnings: [] });

function setup() {
  const client = elasticsearchServiceMock.createElasticsearchClient();
  const documents = new Map<string, { source: object; seqNo: number }>();
  const now = jest.fn(() => 0);
  const store = new ReadingStateStore<typeof decision>(client, now);
  const getDocument = async ({ id, index }: Parameters<typeof client.get>[0]) => {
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
  client.get.mockImplementation(getDocument);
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
  }: Parameters<typeof client.index>[0]) => {
    if (!id || !document || seqNo === undefined) throw new Error('Expected a conditional update');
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
  const updateDocument = async ({
    id,
    index,
    script,
    if_seq_no: seqNo,
  }: Parameters<typeof client.update>[0]) => {
    const stored = documents.get(id);
    if (!stored || stored.seqNo !== seqNo) throw responseError(409);
    if (typeof script !== 'object' || !('params' in script) || !script.params) {
      throw new Error('Expected a lease script');
    }
    const { owner, document } = script.params;
    const { source } = stored;
    if (
      'owner' in source &&
      source.owner === owner &&
      'expires_at' in source &&
      typeof source.expires_at === 'number' &&
      source.expires_at > now()
    ) {
      return replaceDocument({ id, index, document, if_seq_no: seqNo });
    }
    return {
      _id: id,
      _index: index,
      _primary_term: 1,
      _seq_no: stored.seqNo,
      _shards: { total: 1, successful: 1, failed: 0 },
      _version: stored.seqNo + 1,
      result: 'noop' as const,
    };
  };
  client.update.mockImplementation(updateDocument);
  return { client, now, store, getDocument, updateDocument };
}

describe(ReadingStateStore, () => {
  it('distinguishes buckets and preserves a decision when the generator replays a reading', async () => {
    const { store } = setup();
    const id = await store.enqueue(signal);
    expect(await store.enqueue({ ...signal, data: { ...signal.data, bucket_start: 1 } })).not.toBe(
      id
    );
    await store.acquire(first, 10);
    await store.accept(first, id, { type: 'decide', decision });
    await store.finishAccepted(first);
    expect(await store.enqueue({ ...signal, data: { ...signal.data, value: 99 } })).toBe(id);
    await expect(store.readReading('default', id)).resolves.toMatchObject({
      signal,
      status: { phase: 'decided', decision },
    });
    await expect(store.readReading('another-space', id)).resolves.toBeUndefined();
  });

  it('resumes an accepted decision after takeover and refuses the old run', async () => {
    const { now, store } = setup();
    const id = await store.enqueue(signal);
    await expect(store.acquire(first, 10)).resolves.toBe(true);
    await store.accept(first, id, { type: 'decide', decision });
    now.mockReturnValue(10);
    await expect(store.acquire(second, 10)).resolves.toBe(true);
    await expect(store.finishAccepted(first)).rejects.toMatchObject({ name: 'StateConflictError' });
    await store.finishAccepted(second);
    await store.accept(second, id, { type: 'publish' });
    await store.finishAccepted(second);
    await expect(store.readReading('default', id)).resolves.toMatchObject({
      status: { phase: 'published', decision },
    });
  });

  it('rejects a decision write racing with a newer lease owner', async () => {
    const { client, now, store, updateDocument } = setup();
    const id = await store.enqueue(signal);
    await store.acquire(first, 10);
    client.update.mockImplementationOnce(async (request) => {
      now.mockReturnValue(10);
      await store.acquire(second, 10);
      return updateDocument(request);
    });
    await expect(store.accept(first, id, { type: 'decide', decision })).rejects.toMatchObject({
      name: 'StateConflictError',
    });
    await store.finishAccepted(second);
    await expect(store.readReading('default', id)).resolves.toMatchObject({
      status: { phase: 'pending', retries: 0 },
    });
  });

  it('refuses a decision when the reading lookup finishes after lease expiry, before takeover', async () => {
    const { client, now, store, getDocument } = setup();
    const id = await store.enqueue(signal);
    await store.acquire(first, 10);
    client.get.mockImplementationOnce(getDocument).mockImplementationOnce(async (request) => {
      now.mockReturnValue(10);
      return getDocument(request);
    });

    await expect(store.accept(first, id, { type: 'decide', decision })).rejects.toMatchObject({
      name: 'StateConflictError',
    });
    await store.acquire(second, 10);
    await store.finishAccepted(second);
    await expect(store.readReading('default', id)).resolves.toMatchObject({
      status: { phase: 'pending', retries: 0 },
    });
  });

  it('skips a stale published hit without dropping the next queue page', async () => {
    const { client, store, getDocument } = setup();
    const id = await store.enqueue(signal);
    await store.acquire(first, 10);
    await store.accept(first, id, { type: 'decide', decision });
    await store.finishAccepted(first);
    await store.accept(first, id, { type: 'publish' });
    await store.finishAccepted(first);
    const cursor = [0, signal.data.importance, signal.data.bucket_start, signal.group_hash];
    client.search.mockResolvedValue({
      hits: { hits: [{ _index: 'state', _id: id, sort: cursor }] },
      _shards: { successful: 1, failed: 0, total: 1 },
      timed_out: false,
      took: 0,
    });
    client.mget.mockResolvedValue({ docs: [await getDocument({ index: 'state', id })] });

    await expect(store.readReady({ spaceId: 'default', limit: 1 })).resolves.toEqual({
      readings: [],
      after: cursor,
    });
  });

  it('counts each tick only once when an overflow deferral is retried', async () => {
    const { now, store } = setup();
    const id = await store.enqueue(signal);
    await store.acquire(first, 10);
    await store.accept(first, id, { type: 'defer' });
    await store.finishAccepted(first);
    await store.accept(first, id, { type: 'defer' });
    await store.finishAccepted(first);
    now.mockReturnValue(10);
    await store.acquire(second, 10);
    await store.accept(second, id, { type: 'defer' });
    await store.finishAccepted(second);
    await expect(store.readReading('default', id)).resolves.toMatchObject({
      status: { phase: 'pending', retries: 2, last_deferred_run_id: second.runId },
    });
  });
});

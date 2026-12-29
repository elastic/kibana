/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { triageQueueDataStream } from './triage_queue_data_stream';
import { DETECTION_SIGNAL_SOURCE } from '../../../common/constants';
import type { DetectionSignal } from '../../../common/detection_signal';
import { TriageQueueStore } from './triage_queue_store';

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

function setup() {
  const create = jest.fn().mockResolvedValue({ errors: false, items: [] });
  const search = jest.fn();
  const initializeClient = jest.fn().mockResolvedValue({ create, search });
  const store = new TriageQueueStore<typeof decision>({ initializeClient }, 'default');
  const latestWrite = () => create.mock.calls.at(-1)?.[0].documents[0];
  const cursor = [0, 60, 0, 'series'];
  const page = async () => {
    const entry = latestWrite();
    search
      .mockResolvedValueOnce({
        hits: { hits: [{ _source: { queue_id: entry.queue_id }, sort: cursor }] },
      })
      .mockResolvedValueOnce({ hits: { hits: [{ _source: entry }] } });
    return store.readReady({ limit: 1 });
  };
  return { create, search, store, initializeClient, latestWrite, page, cursor };
}

describe(TriageQueueStore, () => {
  it('scopes immutable revisions by space, series and bucket', async () => {
    const { store, create, initializeClient, latestWrite } = setup();
    await expect(store.enqueue({ ...signal, space_id: 'other' })).rejects.toThrow('another space');
    expect(create).not.toHaveBeenCalled();
    const id = await store.enqueue(signal);
    expect(initializeClient).toHaveBeenCalledWith(triageQueueDataStream.name);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ space: 'default', refresh: 'wait_for' })
    );
    const original = latestWrite();
    await store.enqueue(signal);
    expect(latestWrite()._id).toBe(original._id);
    expect(await store.enqueue({ ...signal, data: { ...signal.data, bucket_start: 1 } })).not.toBe(
      id
    );
    expect(await store.enqueue({ ...signal, group_hash: 'another' })).not.toBe(id);
  });

  it('resumes a saved decision and filters published entries only after resolving revisions', async () => {
    const { store, search, page, cursor } = setup();
    await store.enqueue(signal);
    const [pending] = (await page()).entries;
    await expect(store.transition(pending, { type: 'publish' })).rejects.toMatchObject({
      name: 'StateConflictError',
    });
    await store.transition(pending, { type: 'decide', decision });
    const [saved] = (await page()).entries;
    expect(saved.status).toEqual({ phase: 'decided', decision });
    expect(pending.status.phase).toBe('pending');
    await store.transition(saved, { type: 'publish' });
    await expect(page()).resolves.toEqual({ entries: [], after: cursor });
    const [candidates, latest] = search.mock.calls.slice(-2);
    expect(candidates[0].space).toBe('default');
    expect(candidates[0].query).toBeUndefined();
    expect(latest[0]).toMatchObject({
      space: 'default',
      query: { terms: { queue_id: [pending.queue_id] } },
      collapse: { field: 'queue_id' },
      sort: [
        { phase_order: 'desc' },
        { retries: 'desc' },
        { '@timestamp': 'asc' },
        { revision_id: 'asc' },
      ],
    });
  });

  it('counts a deferred run once and rejects transitions from another space', async () => {
    const { store, page, create, initializeClient } = setup();
    await store.enqueue(signal);
    for (const runId of ['first', 'first', 'second']) {
      await store.transition((await page()).entries[0], { type: 'defer', runId });
    }
    const [entry] = (await page()).entries;
    expect(entry.retries).toBe(2);
    expect(create).toHaveBeenCalledTimes(3);
    const other = new TriageQueueStore<typeof decision>({ initializeClient }, 'other');
    await expect(other.transition(entry, { type: 'decide', decision })).rejects.toThrow(
      'another space'
    );
  });

  it('tolerates replay and rejects competing decisions in the same write index', async () => {
    const { store, page, create } = setup();
    await store.enqueue(signal);
    const [pending] = (await page()).entries;
    const conflict = { errors: true, items: [{ create: { status: 409 } }] };
    create.mockResolvedValueOnce(conflict);
    await store.enqueue(signal);
    await store.transition(pending, { type: 'decide', decision });
    create.mockResolvedValueOnce(conflict);
    await expect(
      store.transition(pending, { type: 'decide', decision: { ...decision, eventId: 'other' } })
    ).rejects.toMatchObject({ name: 'StateConflictError' });
    expect(create.mock.calls[2][0].documents[0]._id).toBe(create.mock.calls[3][0].documents[0]._id);
  });

  it('surfaces failed bulk items', async () => {
    const { store, create } = setup();
    create.mockResolvedValueOnce({
      errors: true,
      items: [{ create: { status: 403, error: { reason: 'denied' } } }],
    });
    await expect(store.enqueue(signal)).rejects.toThrow('denied');
  });
});

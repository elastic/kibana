/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createRootWithCorePlugins,
  createTestServers,
  type TestElasticsearchUtils,
} from '@kbn/core-test-helpers-kbn-server';
import type { DataStreamsStart } from '@kbn/core-data-streams-server';
import type { ElasticsearchClient } from '@kbn/core/server';
import { DETECTION_SIGNAL_SOURCE } from '../../../../common/constants';
import type { DetectionSignal } from '../../../../common/detection_signal';
import { EventStore } from '../../events/event_store';
import { applyTriageOutcome } from '../apply_triage_outcome';
import { triageQueueDataStream } from '../triage_queue_data_stream';
import { TriageQueueStore } from '../triage_queue_store';

const decision = { eventId: 'event-1' };
const bucketStart = Date.UTC(2026, 0, 1);

function makeSignal(spaceId: string, series: string, importance: number): DetectionSignal {
  return {
    space_id: spaceId,
    group_hash: series,
    source: DETECTION_SIGNAL_SOURCE,
    scheduled_timestamp: new Date(bucketStart + 60_000).toISOString(),
    type: 'signal',
    status: 'breached',
    data: {
      strategy: 'test',
      strategy_version: 1,
      fingerprint: series,
      entity: { type: 'service', name: series },
      bucket_start: bucketStart,
      bucket_end: bucketStart + 60_000,
      value: 10,
      unit: 'count',
      title: 'Errors up',
      description: 'More errors than usual',
      importance,
      evidence_esql: 'FROM logs-*',
      role: 'primary',
      compare_with_normal: false,
      details: {},
    },
  };
}

describe('TriageQueueStore data stream', () => {
  jest.setTimeout(10 * 60 * 1000);

  let esServer: TestElasticsearchUtils | undefined;
  let root: ReturnType<typeof createRootWithCorePlugins> | undefined;
  let dataStreams: DataStreamsStart;
  let esClient: ElasticsearchClient;

  beforeAll(async () => {
    const { startES } = createTestServers({ adjustTimeout: (timeout) => jest.setTimeout(timeout) });
    esServer = await startES();
    root = createRootWithCorePlugins({}, { oss: true });
    await root.preboot();
    const setup = await root.setup();
    setup.dataStreams.registerDataStream(triageQueueDataStream);
    const start = await root.start();
    dataStreams = start.dataStreams;
    esClient = start.elasticsearch.client.asInternalUser;
  });

  afterAll(async () => {
    await root?.shutdown();
    await esServer?.stop();
  });

  it('resumes a saved decision after a late enqueue lands beyond rollover', async () => {
    const spaceId = 'rollover';
    const store = new TriageQueueStore<typeof decision>(dataStreams, spaceId);
    const signal = makeSignal(spaceId, 'checkout', 60);
    const queueId = await store.enqueue(signal);
    const [pending] = (await store.readReady({ limit: 1 })).entries;
    await store.transition(pending, { type: 'decide', decision });
    await store.transition(pending, { type: 'decide', decision });

    await esClient.indices.rollover({ alias: triageQueueDataStream.name });
    expect(await store.enqueue(signal)).toBe(queueId);

    const { entries } = await store.readReady({ limit: 10 });
    expect(entries).toMatchObject([{ queue_id: queueId, status: { phase: 'decided', decision } }]);

    await store.transition(pending, { type: 'decide', decision: { eventId: 'other-event' } });
    await expect(store.transition(pending, { type: 'decide', decision })).rejects.toMatchObject({
      name: 'StateConflictError',
    });
  });

  it('pages by queue priority across multiple revisions at the same cursor', async () => {
    const spaceId = 'pages';
    const store = new TriageQueueStore<typeof decision>(dataStreams, spaceId);
    const lower = await store.enqueue(makeSignal(spaceId, 'search', 20));
    const higher = await store.enqueue(makeSignal(spaceId, 'checkout', 80));
    const [highPending, lowPending] = (await store.readReady({ limit: 10 })).entries;
    const addedSince = new Date(lowPending['@timestamp']).getTime() + 1;
    await store.transition(highPending, { type: 'defer', runId: 'high-run' });
    await store.transition(lowPending, { type: 'defer', runId: 'low-run' });
    const [highDeferred] = (await store.readReady({ limit: 1 })).entries;
    await store.transition(highDeferred, { type: 'decide', decision });

    const first = await store.readReady({ limit: 1 });
    expect(first.entries).toMatchObject([
      { queue_id: higher, retries: 1, status: { phase: 'decided', decision } },
    ]);
    expect(first.after).toBeDefined();
    const second = await store.readReady({ limit: 1, after: first.after });
    expect(second.entries).toMatchObject([
      {
        queue_id: lower,
        retries: 1,
        status: { phase: 'pending', last_deferred_run_id: 'low-run' },
      },
    ]);
    expect(second.after).toBeDefined();
    await expect(store.readReady({ limit: 1, after: second.after })).resolves.toEqual({
      entries: [],
    });
    const recent = await store.readReady({ limit: 10, phase: 'pending', addedSince });
    expect(recent.entries).toMatchObject([
      { queue_id: lower, retries: 1, status: { phase: 'pending' } },
    ]);
  });

  it('only accepts a matching version of a working event', async () => {
    const spaceId = 'event-writes';
    const store = new EventStore(esClient);
    const signal = makeSignal(spaceId, 'checkout', 60);
    const created = applyTriageOutcome({
      signal,
      triage: { comparison: 'not_compared', outcome: 'new_event', event_id: 'incident' },
      threshold: null,
      nodes: [],
      readingId: 'first',
      now: bucketStart,
    });
    if (!created) {
      throw new Error('Expected the reading to open an event');
    }
    const version = await store.write(created);
    await store.write({ ...created, last_reading_id: 'second' }, version);
    await expect(
      store.write({ ...created, last_reading_id: 'stale' }, version)
    ).rejects.toMatchObject({
      name: 'StateConflictError',
    });
    await expect(store.readById(spaceId, 'incident')).resolves.toMatchObject({
      event: { last_reading_id: 'second' },
    });
    const stored = await store.read({ spaceId, series: ['checkout'] });
    expect(stored.map(({ event }) => event.event_id)).toEqual(['incident']);
    expect((await store.countOpenedSince(spaceId, bucketStart)).get(signal.data.strategy)).toBe(1);
  });
});

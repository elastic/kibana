/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import type { AlertingServerStart } from '@kbn/alerting-v2-plugin/server';
import { ALERT_EVENTS_MAPPINGS } from '@kbn/alerting-v2-schemas';
import type { ElasticsearchClient } from '@kbn/core/server';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { asSpaceId } from '@kbn/core-spaces-common';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import type { TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import { createTestServers } from '@kbn/core-test-helpers-kbn-server';
import type { DetectionSignal } from '../../../../common/detection_signal';
import { getSeriesKey } from '../../strategies/series_key';
import type { DetectionSignalReading } from '../../strategies/types';
import { RuleEventsSignalStore } from '../rule_events_signal_store';
import { wrapReading } from '../wrap_reading';
import { MINUTE_MS } from '../../../../common/time';

const WINDOW_START = Date.UTC(2026, 10, 13, 10, 0);

function createSignal({
  fingerprint,
  minute,
  value,
  spaceId = 'default',
  strategyId = 'error_rate',
  strategyVersion = 1,
  sourceId,
  writtenAtMinute,
}: {
  fingerprint: string;
  minute: number;
  value: number;
  spaceId?: string;
  strategyId?: string;
  strategyVersion?: number;
  sourceId?: string;
  /** The minute of the run that wrote it; a window read again is written by a later run. */
  writtenAtMinute?: number;
}): DetectionSignal {
  const reading: DetectionSignalReading = {
    status: 'breached',
    fingerprint,
    ...(sourceId !== undefined ? { source_id: sourceId } : {}),
    entity: { type: 'service', name: fingerprint },
    bucket_start: WINDOW_START + minute * MINUTE_MS,
    bucket_end: WINDOW_START + (minute + 1) * MINUTE_MS,
    value,
    unit: 'count',
    title: 'Errors up',
    description: 'More errors than usual',
    importance: 50,
    evidence_esql: 'FROM logs-*',
    role: 'primary',
    compare_with_normal: true,
    details: {},
  };
  const result = wrapReading({
    reading,
    strategyId,
    strategyVersion,
    spaceId,
    scheduledMinute:
      writtenAtMinute !== undefined
        ? WINDOW_START + writtenAtMinute * MINUTE_MS
        : reading.bucket_end,
  });
  if (result.dropped) {
    throw new Error(result.note);
  }
  return result.signal;
}

// Runs as the test cluster's superuser, and seeds `.rule-events` with the documents that
// `createSignalEvent` stores. It proves the read against the real mapping; the write goes through
// Alerting v2 and is covered there.
describe('RuleEventsSignalStore reading from .rule-events', () => {
  jest.setTimeout(10 * 60 * 1000);

  let esServer: TestElasticsearchUtils;
  let esClient: ElasticsearchClient;
  let store: RuleEventsSignalStore;

  const seed = async (signals: DetectionSignal[]) => {
    await esClient.bulk({
      operations: signals.flatMap((signal) => [
        { create: { _index: ALERT_EVENTS_DATA_STREAM } },
        { '@timestamp': signal.scheduled_timestamp, ...signal },
      ]),
    });
    await esClient.indices.refresh({ index: ALERT_EVENTS_DATA_STREAM });
  };

  const read = async ({ strategyVersion = 1 }: { strategyVersion?: number } = {}) =>
    store.readHistory({
      spaceId: 'default',
      strategy: 'error_rate',
      strategyVersion,
      series: ['history-a', 'history-b', 'history-missing'].map((fingerprint) => ({ fingerprint })),
      from: WINDOW_START,
      to: WINDOW_START + 2 * MINUTE_MS,
    });

  beforeAll(async () => {
    const { startES } = createTestServers({ adjustTimeout: jest.setTimeout });
    esServer = await startES();
    esClient = esServer.es.getClient();
    await esClient.indices.putIndexTemplate({
      name: ALERT_EVENTS_DATA_STREAM,
      index_patterns: [ALERT_EVENTS_DATA_STREAM],
      data_stream: { hidden: true },
      template: { mappings: ALERT_EVENTS_MAPPINGS },
    });
    await esClient.indices.createDataStream({ name: ALERT_EVENTS_DATA_STREAM });
    store = new RuleEventsSignalStore(
      httpServerMock.createKibanaRequest(),
      {} as AlertingServerStart,
      {} as SpacesPluginStart,
      esClient,
      loggingSystemMock.createLogger()
    );
  });

  afterAll(async () => {
    // Teardown only: a failure to stop must not hide the test result.
    await esServer?.stop().catch(() => {});
  });

  it('reads two series inside a window by bucket start, leaving out other spaces, strategies and versions', async () => {
    await seed([
      createSignal({ fingerprint: 'history-a', minute: 0, value: 1.5 }),
      createSignal({ fingerprint: 'history-a', minute: 1, value: 2.5 }),
      // Starts at the end of the window, so it is out: the window is [from, to).
      createSignal({ fingerprint: 'history-a', minute: 2, value: 9 }),
      createSignal({ fingerprint: 'history-b', minute: 1, value: 7 }),
      // Starts before the window.
      createSignal({ fingerprint: 'history-b', minute: -1, value: 8 }),
      createSignal({ fingerprint: 'history-a', minute: 0, value: 100, spaceId: 'other' }),
      createSignal({ fingerprint: 'history-a', minute: 0, value: 200, strategyId: 'latency' }),
      createSignal({ fingerprint: 'history-a', minute: 0, value: 300, strategyVersion: 2 }),
    ]);

    const history = await read();

    const seriesA = getSeriesKey({ fingerprint: 'history-a' });
    const seriesB = getSeriesKey({ fingerprint: 'history-b' });
    expect([...history.keys()].sort()).toEqual([seriesA, seriesB].sort());
    expect(history.get(seriesA)?.map(({ value }) => value)).toEqual([1.5, 2.5]);
    expect(history.get(seriesB)?.map(({ value }) => value)).toEqual([7]);
    expect((await read({ strategyVersion: 2 })).get(seriesA)?.map(({ value }) => value)).toEqual([
      300,
    ]);
  });

  it('reads only the requested sources of a fingerprint, a series without a source included', async () => {
    await seed([
      createSignal({ fingerprint: 'shared', minute: 0, value: 1, sourceId: 'source-a' }),
      createSignal({ fingerprint: 'shared', minute: 0, value: 2 }),
      createSignal({ fingerprint: 'shared', minute: 0, value: 3, sourceId: 'source-b' }),
    ]);

    const history = await store.readHistory({
      spaceId: 'default',
      strategy: 'error_rate',
      strategyVersion: 1,
      series: [{ fingerprint: 'shared', source_id: 'source-a' }, { fingerprint: 'shared' }],
      from: WINDOW_START,
      to: WINDOW_START + MINUTE_MS,
    });

    expect(
      [...history.entries()].map(([key, readings]) => [key, readings.map(({ value }) => value)])
    ).toEqual(
      expect.arrayContaining([
        [getSeriesKey({ fingerprint: 'shared', source_id: 'source-a' }), [1]],
        [getSeriesKey({ fingerprint: 'shared' }), [2]],
      ])
    );
    expect(history.size).toBe(2);
  });

  it('returns a reading written twice once, as its latest write', async () => {
    // Read again three minutes later, after late data changed the value. The older copy is
    // indexed last, so insertion order can't pick the right one.
    const rewritten = createSignal({
      fingerprint: 'twice',
      minute: 0,
      value: 6,
      writtenAtMinute: 4,
    });
    const first = createSignal({ fingerprint: 'twice', minute: 0, value: 4, writtenAtMinute: 1 });
    await seed([rewritten, first, first]);

    const history = await store.readHistory({
      spaceId: 'default',
      strategy: 'error_rate',
      strategyVersion: 1,
      series: [{ fingerprint: 'twice' }],
      from: WINDOW_START,
      to: WINDOW_START + MINUTE_MS,
    });

    expect(history.get(getSeriesKey({ fingerprint: 'twice' }))?.map(({ value }) => value)).toEqual([
      6,
    ]);
  });

  it('reads the newest signal of each series, the later minute of a tick first', async () => {
    // One tick writes both minutes of a series under the same schedule time; minutes 9 and 10 are
    // later than anything the other cases write, so these two series are the newest in the space.
    await seed([
      createSignal({ fingerprint: 'newest-a', minute: 0, value: 1, writtenAtMinute: 10 }),
      createSignal({ fingerprint: 'newest-a', minute: 1, value: 2, writtenAtMinute: 10 }),
      createSignal({ fingerprint: 'newest-b', minute: 0, value: 3, writtenAtMinute: 9 }),
    ]);

    const signals = await store.readNewest({ spaceId: 'default', limit: 2 });

    expect(signals.map(({ data }) => [data.fingerprint, data.value])).toEqual([
      ['newest-a', 2],
      ['newest-b', 3],
    ]);
  });

  it('reconciles an unmatched supporting reading when the write response is lost before rollover', async () => {
    const initial = createSignal({ fingerprint: 'unmatched', minute: 11, value: 10 });
    const signal: DetectionSignal = {
      ...initial,
      data: {
        ...initial.data,
        role: 'supporting',
        triage: { comparison: 'not_compared', outcome: 'unmatched_supporting' },
      },
    };
    const writer = new RuleEventsSignalStore(
      httpServerMock.createKibanaRequest(),
      {
        getAlertEventsClientWithRequest: async () => ({
          createSignalEvent: async (event, options) => {
            await esClient.create({
              index: ALERT_EVENTS_DATA_STREAM,
              id: options?.documentId ?? 'no-reading-id',
              document: { '@timestamp': event.timestamp, ...signal, data: event.data },
            });
            throw new Error('lost acknowledgement');
          },
        }),
      },
      { spacesService: { getSpaceId: () => asSpaceId(signal.space_id) } },
      esClient,
      loggingSystemMock.createLogger()
    );
    const readingId = 'unmatched-read-once';

    await expect(writer.publish({ detectionSignal: signal, readingId })).rejects.toThrow(
      'lost acknowledgement'
    );
    await esClient.indices.rollover({ alias: ALERT_EVENTS_DATA_STREAM });
    await writer.publish({ detectionSignal: signal, readingId, recovering: true });

    const { hits } = await esClient.search<DetectionSignal>({
      index: ALERT_EVENTS_DATA_STREAM,
      query: { term: { group_hash: signal.group_hash } },
    });
    expect(hits.hits.map(({ _source: source }) => source?.data.triage)).toEqual([
      { comparison: 'not_compared', outcome: 'unmatched_supporting' },
    ]);
  });
});

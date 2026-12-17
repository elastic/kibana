/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../common/indices';
import { deflateSync } from 'zlib';
import type { SearchResponse } from '@elastic/elasticsearch/lib/api/types';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import {
  SESSION_REPLAY_PAGE_MAX_BYTES,
  SESSION_REPLAY_PAGE_RECORDS,
  InvalidReplayCursorError,
  getReplayTabs,
  getSessionReplayEvents,
} from './session_replay';

const SEGMENT = 'segment-1';
const TAB = 'tab-1';

interface RecordOptions {
  sequence: number;
  event: object;
  segmentId?: string;
  chunk?: { index: number; count: number };
  /** The body, instead of the event's JSON. */
  body?: string;
  packed?: boolean;
}

/** A replay record as the `fields` option returns it, with the sort values of its position. */
const record = ({
  sequence,
  event,
  segmentId = SEGMENT,
  chunk,
  body = JSON.stringify(event),
  packed = false,
}: RecordOptions) => ({
  _index: 'logs-rum.replay.otel-default',
  _id: `${segmentId}-${sequence}-${chunk?.index ?? 0}`,
  sort: [1_000 + sequence, segmentId, sequence, chunk?.index ?? 0],
  fields: {
    message: [body],
    'attributes.elastic.replay.segment.id': [segmentId],
    'attributes.elastic.replay.sequence': [sequence],
    ...(chunk
      ? {
          'attributes.elastic.replay.chunk.index': [chunk.index],
          'attributes.elastic.replay.chunk.count': [chunk.count],
        }
      : {}),
    ...(packed ? { 'attributes.elastic.replay.packed': [true] } : {}),
  },
});

const SHARDS = { total: 1, successful: 1, skipped: 0, failed: 0 };

const response = (hits: Array<ReturnType<typeof record>>): SearchResponse =>
  ({ _shards: SHARDS, timed_out: false, hits: { hits } }) as unknown as SearchResponse;

const tabResponse = (tabId: string | undefined): SearchResponse =>
  ({
    _shards: SHARDS,
    timed_out: false,
    hits: {
      hits: tabId
        ? [{ _index: 'x', _id: '1', fields: { 'attributes.browser.tab.id': [tabId] } }]
        : [],
    },
  }) as unknown as SearchResponse;

const meta = { type: 4, timestamp: 1_000, data: { href: 'https://shop.example.com/' } };
const snapshot = { type: 2, timestamp: 1_001, data: { node: { id: 1 } } };
const input = { type: 3, timestamp: 1_002, data: { source: 5 } };

/** What `@rrweb/packer` makes of an event: the event with its mark, deflated, one byte a character. */
const pack = (event: object): string =>
  deflateSync(Buffer.from(JSON.stringify({ ...event, v: 'v1' }), 'utf8')).toString('latin1');

const setup = () => {
  const client = elasticsearchServiceMock.createElasticsearchClient();
  const read = (responses: SearchResponse[]) => {
    for (const next of responses) {
      client.search.mockResolvedValueOnce(next);
    }
  };
  return { client, read };
};

const params = { serviceName: 'shop', sessionId: 's1', indices: LOCAL_INDICES };

describe('getSessionReplayEvents', () => {
  it('returns the events of the first page in order, with no cursor after the last page', async () => {
    const { client, read } = setup();
    read([
      tabResponse(TAB),
      response([
        record({ sequence: 0, event: meta }),
        record({ sequence: 1, event: snapshot }),
        record({ sequence: 2, event: input }),
      ]),
    ]);

    const page = await getSessionReplayEvents(client, params);

    expect(page.events).toEqual([meta, snapshot, input]);
    expect(page.nextCursor).toBeUndefined();
  });

  it('reads the records of the session and its application, of the tab of its first record', async () => {
    const { client, read } = setup();
    read([tabResponse(TAB), response([])]);

    await getSessionReplayEvents(client, params);

    const [tabRequest, eventsRequest] = client.search.mock.calls.map(([request]) => request);
    expect(tabRequest).toMatchObject({
      index: 'logs-rum.replay.otel-*',
      size: 1,
      sort: [{ '@timestamp': { order: 'asc', unmapped_type: 'date' } }],
    });
    const filter = JSON.stringify((eventsRequest?.query as { bool: { filter: object[] } }).bool);
    expect(filter).toContain('"attributes.session.id":"s1"');
    expect(filter).toContain('"resource.attributes.service.name":"shop"');
    expect(filter).toContain('"event_name":"elastic.replay.event"');
    expect(filter).toContain(`"attributes.browser.tab.id":"${TAB}"`);
    expect(eventsRequest?.size).toBe(SESSION_REPLAY_PAGE_RECORDS);
  });

  it('does not filter on a tab when the first record names none', async () => {
    const { client, read } = setup();
    read([tabResponse(undefined), response([record({ sequence: 0, event: meta })])]);

    const page = await getSessionReplayEvents(client, params);

    const [, eventsRequest] = client.search.mock.calls.map(([request]) => request);
    expect(JSON.stringify(eventsRequest?.query)).not.toContain('browser.tab.id');
    expect(page.events).toEqual([meta]);
  });

  it('puts the chunks of a split event back together', async () => {
    const { client, read } = setup();
    const json = JSON.stringify(snapshot);
    read([
      tabResponse(TAB),
      response([
        record({ sequence: 0, event: meta }),
        record({
          sequence: 1,
          event: snapshot,
          body: json.slice(0, 10),
          chunk: { index: 0, count: 2 },
        }),
        record({
          sequence: 1,
          event: snapshot,
          body: json.slice(10),
          chunk: { index: 1, count: 2 },
        }),
      ]),
    ]);

    const { events } = await getSessionReplayEvents(client, params);

    expect(events).toEqual([meta, snapshot]);
  });

  it('unpacks packed events, whole or split', async () => {
    const { client, read } = setup();
    const packed = pack(snapshot);
    read([
      tabResponse(TAB),
      response([
        record({ sequence: 0, event: meta, body: pack(meta), packed: true }),
        record({
          sequence: 1,
          event: snapshot,
          body: packed.slice(0, 8),
          packed: true,
          chunk: { index: 0, count: 2 },
        }),
        record({
          sequence: 1,
          event: snapshot,
          body: packed.slice(8),
          packed: true,
          chunk: { index: 1, count: 2 },
        }),
      ]),
    ]);

    const { events } = await getSessionReplayEvents(client, params);

    expect(events).toEqual([meta, snapshot]);
  });

  it('leaves out an event that lost a chunk, and one that cannot be read', async () => {
    const { client, read } = setup();
    const json = JSON.stringify(snapshot);
    read([
      tabResponse(TAB),
      response([
        record({ sequence: 0, event: meta }),
        record({ sequence: 1, event: snapshot }),
        record({
          sequence: 2,
          event: input,
          body: json.slice(0, 10),
          chunk: { index: 0, count: 3 },
        }),
        record({
          sequence: 2,
          event: input,
          body: json.slice(20),
          chunk: { index: 2, count: 3 },
        }),
        record({ sequence: 3, event: input, body: '{not json' }),
        record({ sequence: 4, event: input, body: JSON.stringify({ note: 'no type' }) }),
        record({ sequence: 5, event: input, body: 'garbage', packed: true }),
        record({ sequence: 6, event: input }),
      ]),
    ]);

    const { events } = await getSessionReplayEvents(client, params);

    expect(events).toEqual([meta, snapshot, input]);
  });

  it('continues a full page from its last complete event, so a split event is read whole', async () => {
    const { client, read } = setup();
    const json = JSON.stringify(snapshot);
    const hits = Array.from({ length: SESSION_REPLAY_PAGE_RECORDS - 2 }, (_, index) =>
      record({
        sequence: index,
        event: index === 0 ? snapshot : { ...input, timestamp: 2_000 + index },
      })
    );
    read([
      tabResponse(TAB),
      response([
        ...hits,
        record({
          sequence: 500,
          event: snapshot,
          body: json.slice(0, 10),
          chunk: { index: 0, count: 3 },
        }),
        record({
          sequence: 500,
          event: snapshot,
          body: json.slice(10, 20),
          chunk: { index: 1, count: 3 },
        }),
      ]),
    ]);

    const first = await getSessionReplayEvents(client, params);

    // The split event is not in this page; it starts the next one.
    expect(first.events).toHaveLength(SESSION_REPLAY_PAGE_RECORDS - 2);
    expect(first.nextCursor).toBeDefined();

    read([
      response([
        record({
          sequence: 500,
          event: snapshot,
          body: json.slice(0, 10),
          chunk: { index: 0, count: 3 },
        }),
        record({
          sequence: 500,
          event: snapshot,
          body: json.slice(10, 20),
          chunk: { index: 1, count: 3 },
        }),
        record({
          sequence: 500,
          event: snapshot,
          body: json.slice(20),
          chunk: { index: 2, count: 3 },
        }),
      ]),
    ]);
    const second = await getSessionReplayEvents(client, { ...params, cursor: first.nextCursor });

    expect(second.events).toEqual([snapshot]);
    expect(second.nextCursor).toBeUndefined();
    // The second page reads after the last record of the first page's last complete event, in the same tab.
    const secondRequest = client.search.mock.calls[2]?.[0];
    expect(secondRequest?.search_after).toEqual([
      1_000 + SESSION_REPLAY_PAGE_RECORDS - 3,
      SEGMENT,
      SESSION_REPLAY_PAGE_RECORDS - 3,
      0,
    ]);
    expect(JSON.stringify(secondRequest?.query)).toContain(`"attributes.browser.tab.id":"${TAB}"`);
    // The tab is not looked up again.
    expect(client.search).toHaveBeenCalledTimes(3);
  });

  it('moves on from a full page of one incomplete event instead of reading it again', async () => {
    const { client, read } = setup();
    read([
      tabResponse(TAB),
      response(
        Array.from({ length: SESSION_REPLAY_PAGE_RECORDS }, (_, index) =>
          record({ sequence: 1, event: snapshot, body: 'x', chunk: { index, count: 999 } })
        )
      ),
    ]);

    const page = await getSessionReplayEvents(client, params);

    expect(page.events).toEqual([]);
    expect(page.nextCursor).toBeDefined();
  });

  it('answers a recording with no records with no events and no cursor', async () => {
    const { client, read } = setup();
    read([tabResponse(undefined), response([])]);

    expect(await getSessionReplayEvents(client, params)).toEqual({
      events: [],
      nextCursor: undefined,
    });
  });

  it('chooses the tab of the first replay event and ignores records that cannot be placed', async () => {
    const { client, read } = setup();
    read([tabResponse(TAB), response([])]);

    await getSessionReplayEvents(client, params);

    const [tabRequest, eventsRequest] = client.search.mock.calls.map(([request]) => request);
    for (const request of [tabRequest, eventsRequest]) {
      const filter = JSON.stringify(request?.query);
      expect(filter).toContain('"event_name":"elastic.replay.event"');
      expect(filter).not.toContain('elastic.replay.start');
      expect(filter).toContain('{"exists":{"field":"attributes.elastic.replay.segment.id"}}');
      expect(filter).toContain('{"exists":{"field":"attributes.elastic.replay.sequence"}}');
    }
  });

  it('fails the page when a shard failed, so the player retries it', async () => {
    const { client, read } = setup();
    read([
      tabResponse(TAB),
      {
        ...response([record({ sequence: 0, event: meta })]),
        _shards: { ...SHARDS, failed: 1 },
      },
    ]);

    await expect(getSessionReplayEvents(client, params)).rejects.toThrow(
      'The replay search was incomplete'
    );
  });

  it('fails the page when the search timed out', async () => {
    const { client, read } = setup();
    read([tabResponse(TAB), { ...response([]), timed_out: true }]);

    await expect(getSessionReplayEvents(client, params)).rejects.toThrow(
      'The replay search was incomplete'
    );
  });

  const clusters = (status: 'successful' | 'skipped' | 'failed') => ({
    total: 1,
    successful: status === 'successful' ? 1 : 0,
    skipped: status === 'skipped' ? 1 : 0,
    running: 0,
    partial: 0,
    failed: status === 'failed' ? 1 : 0,
    details: {
      'eu-west': {
        status,
        indices: 'logs-rum.replay.otel-*',
        timed_out: false,
        _shards: { total: 0, successful: 0, skipped: 0, failed: 0 },
      },
    },
  });

  it.each(['skipped', 'failed'] as const)(
    'fails the page when the cluster the session lives on was %s, not ending the recording',
    async (status) => {
      const { client, read } = setup();
      read([tabResponse(TAB), { ...response([]), _clusters: clusters(status) }]);

      await expect(getSessionReplayEvents(client, params)).rejects.toThrow(
        'The replay search was incomplete: 0 shard failure(s), timed out: false, skipped or failed clusters: eu-west'
      );
    }
  );

  it('reads a page of a search every cluster answered', async () => {
    const { client, read } = setup();
    read([
      tabResponse(TAB),
      { ...response([record({ sequence: 0, event: meta })]), _clusters: clusters('successful') },
    ]);

    await expect(getSessionReplayEvents(client, params)).resolves.toEqual(
      expect.objectContaining({ events: [meta] })
    );
  });

  it('ends a page that has read its share of bytes and carries on from the next event', async () => {
    const { client, read } = setup();
    const largeEvent = (sequence: number) => ({
      type: sequence === 0 ? 2 : 3,
      timestamp: 2_000 + sequence,
      data: { padding: 'x'.repeat(12 * 1024 * 1024) },
    });
    read([
      tabResponse(TAB),
      response([0, 1, 2, 3].map((sequence) => record({ sequence, event: largeEvent(sequence) }))),
    ]);

    const page = await getSessionReplayEvents(client, params);

    // Three events of 12 MiB pass the 32 MiB share; the fourth is left to the next page.
    expect(SESSION_REPLAY_PAGE_MAX_BYTES).toBe(32 * 1024 * 1024);
    expect(page.events).toHaveLength(3);
    expect(page.nextCursor).toBeDefined();

    read([response([record({ sequence: 3, event: largeEvent(3) })])]);
    await getSessionReplayEvents(client, { ...params, cursor: page.nextCursor });

    expect(client.search.mock.calls[2]?.[0]?.search_after).toEqual([1_002, SEGMENT, 2, 0]);
  });

  it('reads an event whose chunk arrived twice', async () => {
    const { client, read } = setup();
    const json = JSON.stringify(snapshot);
    const first = record({
      sequence: 1,
      event: snapshot,
      body: json.slice(0, 10),
      chunk: { index: 0, count: 2 },
    });
    read([
      tabResponse(TAB),
      response([
        first,
        first,
        record({
          sequence: 1,
          event: snapshot,
          body: json.slice(10),
          chunk: { index: 1, count: 2 },
        }),
      ]),
    ]);

    const { events } = await getSessionReplayEvents(client, params);

    expect(events).toEqual([snapshot]);
  });

  it.each([
    ['a position that is not the sort of a record', { after: ['x'] }],
    ['a position of the wrong types', { after: ['x', 1, 'y', 'z'] }],
    ['a position that is too long', { after: [1, 'segment', 1, 0, 9] }],
    ['an oversized segment id', { after: [1, 'x'.repeat(300), 1, 0] }],
    ['an oversized tab id', { tabId: 'x'.repeat(300), after: [1, 'segment', 1, 0] }],
  ])('rejects a cursor with %s before it reaches Elasticsearch', async (_name, cursor) => {
    const { client } = setup();
    const encoded = Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');

    await expect(getSessionReplayEvents(client, { ...params, cursor: encoded })).rejects.toThrow(
      InvalidReplayCursorError
    );
    expect(client.search).not.toHaveBeenCalled();
  });

  it('rejects a cursor it did not make', async () => {
    const { client } = setup();

    await expect(
      getSessionReplayEvents(client, { ...params, cursor: 'not-a-cursor' })
    ).rejects.toThrow(InvalidReplayCursorError);
    await expect(
      getSessionReplayEvents(client, {
        ...params,
        cursor: Buffer.from(JSON.stringify({ after: [] })).toString('base64url'),
      })
    ).rejects.toThrow(InvalidReplayCursorError);
    expect(client.search).not.toHaveBeenCalled();
  });
});

describe('getSessionReplayEvents, tabs and segments', () => {
  const SEGMENT_B = 'segment-2';

  it('plays the tab it is asked for, without looking for the first', async () => {
    const { client, read } = setup();
    read([response([record({ sequence: 0, event: meta })])]);

    await getSessionReplayEvents(client, { ...params, tabId: 'tab-9' });

    expect(client.search).toHaveBeenCalledTimes(1);
    const [request] = client.search.mock.calls.map(([searched]) => searched);
    expect(JSON.stringify(request?.query)).toContain('"attributes.browser.tab.id":"tab-9"');
  });

  it('keeps the tab of the cursor over the one asked for', async () => {
    const { client, read } = setup();
    read([
      tabResponse(TAB),
      response(
        Array.from({ length: SESSION_REPLAY_PAGE_RECORDS }, (_, index) =>
          record({ sequence: index, event: index === 0 ? snapshot : input })
        )
      ),
    ]);
    const first = await getSessionReplayEvents(client, params);
    read([response([])]);

    await getSessionReplayEvents(client, { ...params, tabId: 'tab-9', cursor: first.nextCursor });

    const request = client.search.mock.calls[2]?.[0];
    expect(JSON.stringify(request?.query)).toContain(`"attributes.browser.tab.id":"${TAB}"`);
    expect(JSON.stringify(request?.query)).not.toContain('tab-9');
  });

  it('plays a segment that lost its first full snapshot from its next one', async () => {
    const { client, read } = setup();
    const later = { ...snapshot, timestamp: 3_001 };
    read([
      tabResponse(TAB),
      response([
        record({ sequence: 5, event: { ...input, timestamp: 3_000 } }),
        record({ sequence: 6, event: { ...input, timestamp: 3_000 } }),
        record({ sequence: 7, event: { ...meta, timestamp: 3_001 } }),
        record({ sequence: 8, event: later }),
        record({ sequence: 9, event: { ...input, timestamp: 3_002 } }),
      ]),
    ]);

    const { events } = await getSessionReplayEvents(client, params);

    expect(events).toEqual([{ ...meta, timestamp: 3_001 }, later, { ...input, timestamp: 3_002 }]);
  });

  it('leaves out a segment that has no full snapshot at all, keeping what frames the page', async () => {
    const { client, read } = setup();
    read([
      tabResponse(TAB),
      response([record({ sequence: 0, event: meta }), record({ sequence: 1, event: input })]),
    ]);

    const { events } = await getSessionReplayEvents(client, params);

    expect(events).toEqual([meta]);
  });

  it('plays the segments that follow a segment that cannot be played', async () => {
    const { client, read } = setup();
    const next = (event: object, sequence: number) =>
      record({ sequence, event, segmentId: SEGMENT_B });
    read([
      tabResponse(TAB),
      response([
        record({ sequence: 3, event: { ...input, timestamp: 2_000 } }),
        { ...next({ ...meta, timestamp: 4_000 }, 0), sort: [4_000, SEGMENT_B, 0, 0] },
        { ...next({ ...snapshot, timestamp: 4_001 }, 1), sort: [4_001, SEGMENT_B, 1, 0] },
        { ...next({ ...input, timestamp: 4_002 }, 2), sort: [4_002, SEGMENT_B, 2, 0] },
      ]),
    ]);

    const { events } = await getSessionReplayEvents(client, params);

    expect(events).toEqual([
      { ...meta, timestamp: 4_000 },
      { ...snapshot, timestamp: 4_001 },
      { ...input, timestamp: 4_002 },
    ]);
  });

  it('carries the segment being played to the next page', async () => {
    const { client, read } = setup();
    read([
      tabResponse(TAB),
      response(
        Array.from({ length: SESSION_REPLAY_PAGE_RECORDS }, (_, index) =>
          record({ sequence: index, event: index === 0 ? snapshot : input })
        )
      ),
    ]);
    const first = await getSessionReplayEvents(client, params);
    read([response([record({ sequence: SESSION_REPLAY_PAGE_RECORDS, event: input })])]);

    const second = await getSessionReplayEvents(client, { ...params, cursor: first.nextCursor });

    expect(first.events).toHaveLength(SESSION_REPLAY_PAGE_RECORDS);
    // The second page has no snapshot of its own, and its event is still played.
    expect(second.events).toEqual([input]);
  });

  it('does not play the events of a segment whose snapshot a page ago belonged to another', async () => {
    const { client } = setup();
    const cursor = Buffer.from(
      JSON.stringify({ tabId: TAB, playing: 'another-segment', after: [1_000, SEGMENT, 4, 0] })
    ).toString('base64url');
    client.search.mockResolvedValueOnce(response([record({ sequence: 5, event: input })]));

    const { events } = await getSessionReplayEvents(client, { ...params, cursor });

    expect(events).toEqual([]);
  });
});

describe('getReplayTabs', () => {
  const bucket = (
    key: string,
    {
      first = 1_000,
      last = 9_000,
      segments = 2,
      snapshots = 2,
      trigger,
    }: {
      first?: number | null;
      last?: number | null;
      segments?: number;
      snapshots?: number;
      trigger?: string;
    } = {}
  ) => ({
    key,
    events: { first: { value: first }, last: { value: last }, segments: { value: segments } },
    snapshots: { segments: { value: snapshots } },
    starts: {
      first: {
        hits: {
          hits: trigger ? [{ fields: { 'attributes.elastic.replay.trigger': [trigger] } }] : [],
        },
      },
    },
  });

  const tabsResponse = (buckets: Array<ReturnType<typeof bucket>>): SearchResponse =>
    ({
      _shards: SHARDS,
      timed_out: false,
      hits: { hits: [] },
      aggregations: { tabs: { buckets } },
    }) as unknown as SearchResponse;

  it('lists the tabs with their page loads, the ones that can be played and how they started', async () => {
    const { client, read } = setup();
    read([
      tabsResponse([
        bucket('tab-1', { trigger: 'sampled' }),
        bucket('tab-2', { first: 2_000, last: 3_000, segments: 3, snapshots: 1, trigger: 'error' }),
      ]),
    ]);

    const tabs = await getReplayTabs(client, params);

    expect(tabs).toEqual([
      {
        tabId: 'tab-1',
        startTimestamp: 1_000,
        endTimestamp: 9_000,
        segments: 2,
        playableSegments: 2,
        trigger: 'sampled',
      },
      {
        tabId: 'tab-2',
        startTimestamp: 2_000,
        endTimestamp: 3_000,
        segments: 3,
        playableSegments: 1,
        trigger: 'error',
      },
    ]);
  });

  it('reads no event body: it aggregates the records of the session, in the order the tabs started', async () => {
    const { client, read } = setup();
    read([tabsResponse([])]);

    await getReplayTabs(client, params);

    const [request] = client.search.mock.calls.map(([searched]) => searched);
    expect(request).toMatchObject({ index: 'logs-rum.replay.otel-*', size: 0, _source: false });
    expect(request?.aggs?.tabs).toMatchObject({
      terms: { field: 'attributes.browser.tab.id', order: { 'events>first': 'asc' } },
    });
    const filter = JSON.stringify(request?.query);
    expect(filter).toContain('"attributes.session.id":"s1"');
    expect(filter).toContain('"resource.attributes.service.name":"shop"');
    expect(filter).toContain('elastic.replay.event');
    expect(filter).toContain('elastic.replay.start');
    expect(JSON.stringify(request?.aggs)).toContain('"attributes.elastic.replay.event.type":2');
  });

  it('lists no tab that has start records and no event, and reads no trigger it does not know', async () => {
    const { client, read } = setup();
    read([
      tabsResponse([
        bucket('empty', { first: null, last: null, segments: 0, snapshots: 0 }),
        bucket('tab-1', { trigger: 'manual' }),
      ]),
    ]);

    const tabs = await getReplayTabs(client, params);

    expect(tabs.map(({ tabId, trigger }) => ({ tabId, trigger }))).toEqual([
      { tabId: 'tab-1', trigger: null },
    ]);
  });

  it('lists no tab for a session without a recording', async () => {
    const { client, read } = setup();
    read([{ _shards: SHARDS, timed_out: false, hits: { hits: [] } } as unknown as SearchResponse]);

    expect(await getReplayTabs(client, params)).toEqual([]);
  });

  it('fails when the search was incomplete, as a missing tab would hide a recording', async () => {
    const { client, read } = setup();
    read([{ ...tabsResponse([]), timed_out: true }]);

    await expect(getReplayTabs(client, params)).rejects.toThrow('The replay search was incomplete');
  });
});

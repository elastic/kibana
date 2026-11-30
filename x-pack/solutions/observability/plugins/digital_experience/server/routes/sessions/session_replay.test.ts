/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { deflateSync } from 'zlib';
import type { SearchResponse } from '@elastic/elasticsearch/lib/api/types';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import {
  SESSION_REPLAY_PAGE_RECORDS,
  InvalidReplayCursorError,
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

const response = (hits: Array<ReturnType<typeof record>>): SearchResponse =>
  ({ hits: { hits } }) as unknown as SearchResponse;

const tabResponse = (tabId: string | undefined): SearchResponse =>
  ({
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

const params = { serviceName: 'shop', sessionId: 's1' };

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
        record({
          sequence: 1,
          event: snapshot,
          body: json.slice(0, 10),
          chunk: { index: 0, count: 3 },
        }),
        record({
          sequence: 1,
          event: snapshot,
          body: json.slice(20),
          chunk: { index: 2, count: 3 },
        }),
        record({ sequence: 2, event: input, body: '{not json' }),
        record({ sequence: 3, event: input, body: JSON.stringify({ note: 'no type' }) }),
        record({ sequence: 4, event: input, body: 'garbage', packed: true }),
        record({ sequence: 5, event: input }),
      ]),
    ]);

    const { events } = await getSessionReplayEvents(client, params);

    expect(events).toEqual([meta, input]);
  });

  it('continues a full page from its last complete event, so a split event is read whole', async () => {
    const { client, read } = setup();
    const json = JSON.stringify(snapshot);
    const hits = Array.from({ length: SESSION_REPLAY_PAGE_RECORDS - 2 }, (_, index) =>
      record({ sequence: index, event: { ...input, timestamp: 2_000 + index } })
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

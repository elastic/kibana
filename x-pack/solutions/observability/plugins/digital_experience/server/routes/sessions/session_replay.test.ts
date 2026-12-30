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
  buildSessionReplayVideoUrl,
  getSessionReplayEvents,
  getSessionReplayVideo,
  parseByteRange,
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
    expect(filter).toContain('"attributes.session.id":["s1","S1"]');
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
      type: 3,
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

  it('reassembles Android B2 mp4/h264 video segment events, strips base64 data, and attaches same-origin URL', async () => {
    const videoEvent = {
      type: 5,
      timestamp: 1_700_000_000_000,
      data: {
        tag: 'video',
        payload: {
          mime: 'video/mp4',
          codecs: 'avc1.42E01E',
          width: 540,
          height: 1200,
          startTimestamp: 1_700_000_000_000,
          endTimestamp: 1_700_000_015_000,
          frameCount: 15,
          data: 'AAAAIGZ0eXBpc29t',
          url: 'https://evil.example/should-be-stripped.mp4',
        },
      },
    };
    const json = JSON.stringify(videoEvent);
    const { client, read } = setup();
    read([
      tabResponse(undefined),
      response([
        record({
          sequence: 0,
          event: videoEvent,
          body: json.slice(0, 60),
          chunk: { index: 0, count: 2 },
        }),
        record({
          sequence: 0,
          event: videoEvent,
          body: json.slice(60),
          chunk: { index: 1, count: 2 },
        }),
      ]),
    ]);

    const page = await getSessionReplayEvents(client, {
      serviceName: 'trailmap-android',
      sessionId: 'android-session-1',
      indices: LOCAL_INDICES,
      basePath: '/kbn/s/obs',
      cluster: 'eu-west',
    });

    expect(page.events).toEqual([
      {
        type: 5,
        timestamp: 1_700_000_000_000,
        data: {
          tag: 'video',
          payload: {
            mime: 'video/mp4',
            codecs: 'avc1.42E01E',
            width: 540,
            height: 1200,
            startTimestamp: 1_700_000_000_000,
            endTimestamp: 1_700_000_015_000,
            frameCount: 15,
            url: '/kbn/s/obs/internal/digital_experience/applications/trailmap-android/sessions/android-session-1/replay/video/segment-1/0?elasticInternalOrigin=true&cluster=eu-west',
          },
        },
      },
    ]);
    expect(page.nextCursor).toBeUndefined();
    const [, eventsRequest] = client.search.mock.calls.map(([request]) => request);
    expect(JSON.stringify(eventsRequest)).not.toContain('browser.tab.id');
  });

  it('matches uppercase iOS and React Native session IDs when queried with a lowercased sessionId', async () => {
    const videoEvent = {
      type: 5,
      timestamp: 1_700_000_000_000,
      data: {
        tag: 'video',
        payload: {
          mime: 'video/mp4',
          codecs: 'avc1.42E01E',
          width: 540,
          height: 1200,
          startTimestamp: 1_700_000_000_000,
          endTimestamp: 1_700_000_015_000,
          frameCount: 15,
          data: 'AAAAIGZ0eXBpc29t',
        },
      },
    };
    const { client, read } = setup();
    read([tabResponse(undefined), response([record({ sequence: 0, event: videoEvent })])]);

    const sessionId = 'a1b2c3d4-e5f6-4789-abcd-ef0123456789';
    const page = await getSessionReplayEvents(client, {
      serviceName: 'ride-ios',
      sessionId,
      indices: LOCAL_INDICES,
    });

    expect(page.events).toEqual([
      {
        type: 5,
        timestamp: 1_700_000_000_000,
        data: {
          tag: 'video',
          payload: {
            mime: 'video/mp4',
            codecs: 'avc1.42E01E',
            width: 540,
            height: 1200,
            startTimestamp: 1_700_000_000_000,
            endTimestamp: 1_700_000_015_000,
            frameCount: 15,
            url: `/internal/digital_experience/applications/ride-ios/sessions/${sessionId}/replay/video/segment-1/0?elasticInternalOrigin=true`,
          },
        },
      },
    ]);
    const [tabRequest, eventsRequest] = client.search.mock.calls.map(([request]) => request);
    for (const req of [tabRequest, eventsRequest]) {
      const filter = JSON.stringify((req?.query as { bool: { filter: object[] } }).bool);
      expect(filter).toContain(
        `"attributes.session.id":["${sessionId}","${sessionId.toUpperCase()}"]`
      );
      expect(filter).not.toContain('browser.tab.id');
    }
  });
});

describe('getSessionReplayVideo', () => {
  const SAMPLE_MP4_BASE64 = 'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDE=';
  const videoEvent = {
    type: 5,
    timestamp: 1_700_000_000_000,
    data: {
      tag: 'video',
      payload: {
        mime: 'video/mp4',
        width: 540,
        height: 1200,
        startTimestamp: 1_700_000_000_000,
        endTimestamp: 1_700_000_015_000,
        data: SAMPLE_MP4_BASE64,
      },
    },
  };

  it('reassembles chunked video records and returns raw MP4 bytes', async () => {
    const json = JSON.stringify(videoEvent);
    const { client, read } = setup();
    read([
      response([
        record({
          segmentId: 'seg-a',
          sequence: 2,
          event: videoEvent,
          body: json.slice(0, 70),
          chunk: { index: 0, count: 2 },
        }),
        record({
          segmentId: 'seg-a',
          sequence: 2,
          event: videoEvent,
          body: json.slice(70),
          chunk: { index: 1, count: 2 },
        }),
      ]),
    ]);

    const bytes = await getSessionReplayVideo(client, {
      serviceName: 'trailmap-android',
      sessionId: 'android-session-1',
      segmentId: 'seg-a',
      sequence: 2,
      indices: LOCAL_INDICES,
    });

    expect(bytes).toEqual(Buffer.from(SAMPLE_MP4_BASE64, 'base64'));
    expect(bytes?.subarray(4, 8).toString('ascii')).toBe('ftyp');
  });

  it('returns null when the segment is missing, incomplete, non-video, or has invalid base64', async () => {
    const { client, read } = setup();
    read([
      response([]),
      response([
        record({
          segmentId: 'seg-a',
          sequence: 0,
          event: videoEvent,
          body: '{"type":5',
          chunk: { index: 0, count: 2 },
        }),
      ]),
      response([
        record({
          segmentId: 'seg-a',
          sequence: 0,
          event: { type: 4, timestamp: 1_700_000_000_000, data: { width: 800, height: 600 } },
        }),
      ]),
      response([
        record({
          segmentId: 'seg-a',
          sequence: 0,
          event: {
            ...videoEvent,
            data: { tag: 'video', payload: { ...videoEvent.data.payload, data: '%%%bad%%%' } },
          },
        }),
      ]),
    ]);

    const query = {
      serviceName: 'trailmap-android',
      sessionId: 'android-session-1',
      segmentId: 'seg-a',
      sequence: 0,
      indices: LOCAL_INDICES,
    };
    await expect(getSessionReplayVideo(client, query)).resolves.toBeNull();
    await expect(getSessionReplayVideo(client, query)).resolves.toBeNull();
    await expect(getSessionReplayVideo(client, query)).resolves.toBeNull();
    await expect(getSessionReplayVideo(client, query)).resolves.toBeNull();
  });
});

describe('buildSessionReplayVideoUrl', () => {
  it('encodes path parameters, includes elasticInternalOrigin, normalizes trailing slashes, and appends cluster when present', () => {
    expect(
      buildSessionReplayVideoUrl({
        basePath: '/kbn/s/obs/',
        serviceName: 'shop/app',
        sessionId: 'sess 1',
        segmentId: 'seg/a',
        sequence: 3,
        cluster: 'eu-west',
      })
    ).toBe(
      '/kbn/s/obs/internal/digital_experience/applications/shop%2Fapp/sessions/sess%201/replay/video/seg%2Fa/3?elasticInternalOrigin=true&cluster=eu-west'
    );
    expect(
      buildSessionReplayVideoUrl({
        basePath: '',
        serviceName: 'trailmap-android',
        sessionId: 'sess-1',
        segmentId: 'seg-1',
        sequence: 0,
      })
    ).toBe(
      '/internal/digital_experience/applications/trailmap-android/sessions/sess-1/replay/video/seg-1/0?elasticInternalOrigin=true'
    );
  });
});

describe('parseByteRange', () => {
  it('parses explicit, open-ended, suffix, clamped, and 1-byte probe ranges', () => {
    expect(parseByteRange('bytes=0-3', 10)).toEqual({ kind: 'valid', start: 0, end: 3 });
    expect(parseByteRange('bytes=0-0', 10)).toEqual({ kind: 'valid', start: 0, end: 0 });
    expect(parseByteRange('bytes=4-', 10)).toEqual({ kind: 'valid', start: 4, end: 9 });
    expect(parseByteRange('bytes=-4', 10)).toEqual({ kind: 'valid', start: 6, end: 9 });
    expect(parseByteRange('bytes=-50', 10)).toEqual({ kind: 'valid', start: 0, end: 9 });
    expect(parseByteRange('bytes=2-999', 10)).toEqual({ kind: 'valid', start: 2, end: 9 });
  });

  it.each([
    ['out of bounds start', 'bytes=10-', 10],
    ['inverted range', 'bytes=5-2', 10],
    ['zero suffix', 'bytes=-0', 10],
    ['empty range', 'bytes=-', 10],
    ['multi-range', 'bytes=0-1, 2-3', 10],
    ['non-bytes unit', 'items=0-3', 10],
    ['empty resource', 'bytes=0-0', 0],
  ])('rejects unsatisfiable range: %s', (_label, header, total) => {
    expect(parseByteRange(header, total)).toEqual({ kind: 'unsatisfiable' });
  });
});

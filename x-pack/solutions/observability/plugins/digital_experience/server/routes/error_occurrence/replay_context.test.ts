/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SearchResponse } from '@elastic/elasticsearch/lib/api/types';
import { resolveIndices } from '../../../common/indices';
import type { JsErrorOccurrence } from '../../../common/types/errors';
import { createTracedEsClientMock } from '../../lib/create_digital_experience_traced_es_client.test_helpers';
import { getErrorReplayContext } from './replay_context';

const occurrence: JsErrorOccurrence = {
  cursor: 'cursor',
  timestamp: '2026-12-13T12:00:08.500Z',
  sessionId: 'session',
  tabId: 'first',
  type: null,
  message: null,
  stacktrace: null,
  browser: null,
  version: null,
  traceId: null,
  hasPrevious: false,
  hasNext: false,
};

const event = (seconds: number, segment = 'page-1', cluster = '') => ({
  _index: `${cluster}logs-rum.replay.otel-default`,
  _id: String(seconds),
  fields: {
    '@timestamp': [new Date(Date.UTC(2026, 11, 13, 12, 0, seconds)).toISOString()],
    'attributes.browser.tab.id': ['first'],
    'attributes.elastic.replay.segment.id': [segment],
  },
});

const response = (...hits: Array<ReturnType<typeof event>>): SearchResponse => ({
  took: 1,
  timed_out: false,
  _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
  hits: { hits },
});

const setup = (...responses: SearchResponse[]) => {
  const { client, esClient } = createTracedEsClientMock();
  responses.forEach((result) => client.search.mockResolvedValueOnce(result));
  const search = {
    esClient,
    indices: resolveIndices(['eu']),
    serviceName: 'shop',
    start: 0,
    end: 1,
  };
  return {
    client,
    read: (overrides?: Partial<JsErrorOccurrence>) =>
      getErrorReplayContext(search, { ...occurrence, ...overrides }),
  };
};

describe('getErrorReplayContext', () => {
  it('reads only event metadata and measures from the first event, not the current segment', async () => {
    const { read, client } = setup(
      response(event(1, 'page-1', 'eu:')),
      response(event(8, 'page-2', 'eu:')),
      response(event(9, 'page-2', 'eu:'))
    );
    await expect(read()).resolves.toEqual({ offsetMs: 7500, cluster: 'eu' });

    const [first, before, after] = client.search.mock.calls.map(([request]) => request);
    for (const request of [first, before, after]) {
      expect(request).toMatchObject({
        _source: false,
        size: 1,
        docvalue_fields: [
          '@timestamp',
          'attributes.browser.tab.id',
          'attributes.elastic.replay.segment.id',
        ],
      });
      expect(request?.fields).toBeUndefined();
      expect(request?.query?.bool?.filter).toEqual(
        expect.arrayContaining([
          { term: { 'resource.attributes.service.name': 'shop' } },
          { term: { 'attributes.session.id': 'session' } },
          { term: { event_name: 'elastic.replay.event' } },
          { exists: { field: 'attributes.elastic.replay.segment.id' } },
          { exists: { field: 'attributes.elastic.replay.sequence' } },
        ])
      );
    }
    expect(first?.index).toBe('logs-rum.replay.otel-*,eu:logs-rum.replay.otel-*');
    expect(first?.query?.bool?.filter).toHaveLength(5);
    for (const request of [before, after]) {
      expect(request?.index).toBe('eu:logs-rum.replay.otel-*');
      expect(request?.query?.bool?.filter).toContainEqual({
        term: { 'attributes.browser.tab.id': 'first' },
      });
    }
    expect(before?.query?.bool?.filter).toContainEqual({
      range: { '@timestamp': { lte: occurrence.timestamp } },
    });
    expect(after?.query?.bool?.filter).toContainEqual({
      range: { '@timestamp': { gte: occurrence.timestamp } },
    });
  });

  it('allows the matching first tab when the exception has no tab id', async () => {
    const { read } = setup(response(event(0)), response(event(8)), response(event(9)));
    await expect(read({ tabId: null })).resolves.toEqual({ offsetMs: 8500 });
  });

  it('includes the first instant of a recording without tab ids', async () => {
    const start = event(8);
    const first = response({
      ...start,
      fields: { ...start.fields, 'attributes.browser.tab.id': [] },
    });
    const { read, client } = setup(first, first, first);
    await expect(read({ timestamp: start.fields['@timestamp'][0] })).resolves.toEqual({
      offsetMs: 0,
    });
    expect(client.search.mock.calls[1][0]?.index).toBe('logs-rum.replay.otel-*');
    expect(client.search.mock.calls[1][0]?.query?.bool?.filter).not.toContainEqual({
      term: { 'attributes.browser.tab.id': 'first' },
    });
  });

  it('skips the lookup without a session or valid timestamp', async () => {
    const { read, client } = setup();
    await expect(read({ sessionId: null })).resolves.toBeUndefined();
    await expect(read({ timestamp: 'invalid' })).resolves.toBeUndefined();
    expect(client.search).not.toHaveBeenCalled();
  });

  it('does not offer the recording of a different tab', async () => {
    const { read, client } = setup(response(event(0)));
    await expect(read({ tabId: 'second' })).resolves.toBeUndefined();
    expect(client.search).toHaveBeenCalledTimes(1);
  });

  it.each([
    { reason: 'no recording', replies: [response()] },
    { reason: 'before the start', replies: [response(event(9))] },
    { reason: 'after the end', replies: [response(event(0)), response(event(8)), response()] },
    {
      reason: 'between segments',
      replies: [response(event(0)), response(event(8)), response(event(10, 'page-2'))],
    },
  ])('omits replay when $reason', async ({ replies }) => {
    await expect(setup(...replies).read()).resolves.toBeUndefined();
  });

  it('does not fail the occurrence when the replay index cannot be read', async () => {
    const { read, client } = setup();
    client.search.mockRejectedValueOnce(new Error('index unavailable'));
    await expect(read()).resolves.toBeUndefined();
  });
});

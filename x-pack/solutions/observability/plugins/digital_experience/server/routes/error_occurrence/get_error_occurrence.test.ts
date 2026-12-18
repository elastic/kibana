/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../common/indices';
import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../lib/create_digital_experience_traced_es_client.test_helpers';
import { httpRequestDocuments, inEnvironmentFilter } from '../../lib/otel/queries';
import { errorsGroupsFilter } from '../errors/otel/errors_query';
import { getErrorOccurrence, isValidCursor } from './get_error_occurrence';

const fingerprint = 'a'.repeat(64);
const search = {
  indices: LOCAL_INDICES,
  serviceName: 'shop',
  start: Date.parse('2026-12-13T19:35Z'),
  end: Date.parse('2026-12-13T20:35Z'),
};
const timestamp = '2026-12-13T20:00:00.123456789Z';
const tie = 'b'.repeat(64);
const row = { _index: 'logs-browser.otel-default', timestamp, tie };

describe('getErrorOccurrence', () => {
  it('restricts the fingerprint to the filtered group, returning null without a match', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(esqlResponse([]));
    const params = {
      ...search,
      environment: 'production',
      kuery: { match: { 'service.version': '1.0' } },
      filters: { browser: [{ value: 'Chrome', exclude: false }] },
    };
    await expect(
      getErrorOccurrence({ ...params, esClient }, fingerprint, { direction: 'latest' })
    ).resolves.toEqual({ occurrence: null, breadcrumbs: [] });
    const [[request]] = client.esql.query.mock.calls;
    expect(request).toMatchObject({
      filter: errorsGroupsFilter(params),
      params: [{ fingerprint }],
    });
    expect(request?.query).toContain('filter_browser IN ("Chrome")');
    expect(request?.query).toContain('WHERE fingerprint == ?fingerprint');
    expect(request?.query).toContain('SORT @timestamp DESC, tie DESC | LIMIT 2');
    expect(client.search).not.toHaveBeenCalled();
  });

  it.each([
    ['first', 'next', 'ASC', '>'],
    ['latest', 'previous', 'DESC', '<'],
  ] as const)(
    'walks from %s across equal timestamps without skipping the last event',
    async (direction, step, order, comparison) => {
      const { client, esClient } = createTracedEsClientMock();
      const other = { ...row, tie: (step === 'next' ? 'c' : 'a').repeat(64) };
      client.esql.query
        .mockResolvedValueOnce(esqlResponse([row, other]))
        .mockResolvedValueOnce(esqlResponse([other]));
      const { occurrence } = await getErrorOccurrence({ ...search, esClient }, fingerprint, {
        direction,
      });
      const cursor = occurrence?.cursor ?? '';
      expect(isValidCursor(cursor)).toBe(true);
      expect(occurrence).toMatchObject({
        hasNext: step === 'next',
        hasPrevious: step === 'previous',
        sessionId: null,
        stacktrace: null,
      });
      const result = await getErrorOccurrence({ ...search, esClient }, fingerprint, {
        direction: step,
        cursor,
      });
      expect(result.occurrence?.cursor).not.toBe(cursor);
      expect(result.occurrence).toMatchObject({
        timestamp,
        hasNext: step === 'previous',
        hasPrevious: step === 'next',
      });
      const request = client.esql.query.mock.calls[1][0];
      expect(request?.params).toEqual([{ fingerprint }, { timestamp }, { tie }]);
      expect(request?.query).toContain(`@timestamp == cursor_time AND tie ${comparison} ?tie`);
      expect(request?.query).toContain(`SORT @timestamp ${order}, tie ${order} | LIMIT 2`);
      expect(client.search).not.toHaveBeenCalled();
    }
  );

  it('names the remote cluster the occurrence was read from, and none for this cluster', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query
      .mockResolvedValueOnce(
        esqlResponse([{ ...row, _index: 'eu-west:logs-browser.otel-default' }])
      )
      .mockResolvedValueOnce(esqlResponse([row]));
    const remote = await getErrorOccurrence({ ...search, esClient }, fingerprint, {
      direction: 'latest',
    });
    const local = await getErrorOccurrence({ ...search, esClient }, fingerprint, {
      direction: 'latest',
    });
    expect(remote.occurrence?.cluster).toBe('eu-west');
    expect(local.occurrence).not.toHaveProperty('cluster');
  });

  it('returns only earlier session activity in chronological order, without query strings or payloads', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(
      esqlResponse([
        {
          ...row,
          session_id: 's',
          environment: 'prod',
          app_version: '1.2',
          browser_name: 'Firefox',
          trace_id: 'trace',
          type: 'Error',
          message: 'failed',
          stacktrace: 'at checkout',
        },
      ])
    );
    const events = [
      {
        event_name: ['exception'],
        'attributes.exception.type': ['TypeError'],
        'attributes.exception.message': ['private'],
      },
      {
        'attributes.http.request.method': ['GET'],
        'attributes.url.full': ['https://user:pw@shop.test/api?token=private'],
        'attributes.http.response.status_code': [404],
      },
      {
        name: ['click'],
        'attributes.browser.tag_name': ['BUTTON'],
        'attributes.browser.css_selector': ['private'],
      },
      {
        event_name: ['browser.navigation'],
        'attributes.url.full': ['https://shop.test/checkout?code=private#fragment'],
      },
    ];
    const hits = events.map((event, index) => ({
      fields: { '@timestamp': [`2026-12-13T19:59:0${4 - index}Z`], ...event },
    }));
    client.search.mockResolvedValue({ body: { hits: { hits } } } as never);
    const result = await getErrorOccurrence({ ...search, esClient }, fingerprint, {
      direction: 'latest',
    });
    expect(result.occurrence).toMatchObject({
      timestamp,
      sessionId: 's',
      version: '1.2',
      browser: 'Firefox',
      traceId: 'trace',
      type: 'Error',
      message: 'failed',
      stacktrace: 'at checkout',
      hasPrevious: false,
      hasNext: false,
    });
    expect(result.breadcrumbs.map(({ kind, label }) => [kind, label])).toEqual([
      ['navigation', '/checkout'],
      ['click', '<BUTTON>'],
      ['request', 'GET /api 404'],
      ['error', 'TypeError'],
    ]);
    expect(client.search.mock.calls[0][0]).toMatchObject({
      _source: false,
      size: 8,
      sort: [{ '@timestamp': 'desc' }],
      query: {
        bool: {
          should: expect.arrayContaining([{ bool: { filter: httpRequestDocuments() } }]),
          filter: expect.arrayContaining([
            {
              range: {
                '@timestamp': {
                  gte: new Date(search.start).toISOString(),
                  lt: timestamp,
                  format: 'strict_date_optional_time_nanos',
                },
              },
            },
            { term: { 'service.name': 'shop' } },
            { term: { 'attributes.session.id': 's' } },
            inEnvironmentFilter('prod'),
          ]),
        },
      },
    });
  });

  it('isolates optional context errors but propagates occurrence failures', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query
      .mockResolvedValueOnce(esqlResponse([{ ...row, session_id: 's' }]))
      .mockRejectedValueOnce(new Error('occurrence'));
    client.search.mockRejectedValue(new Error('context'));
    const load = () =>
      getErrorOccurrence({ ...search, esClient }, fingerprint, { direction: 'first' });
    await expect(load()).resolves.toMatchObject({
      occurrence: { timestamp },
      breadcrumbs: [],
      contextUnavailable: true,
    });
    await expect(load()).rejects.toThrow('occurrence');
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { QUERY_LOGS_INDEX, QUERY_LOGS_OPAQUE_ID, QUERY_LOGS_SELF_SEARCH } from '../constants';
import { getRecentQueries } from './get_recent_queries';
import {
  BACKGROUND_FILTER,
  PROBLEM_FILTER,
  PROBLEM_FILTERS,
  SLOW_FILTER,
} from '../../common/query_filters';

const request = {
  range: '1h',
  to: 3600123,
  sortField: 'timestamp',
  sortDirection: 'desc',
} as const;
const { signal } = new AbortController();
const empty = {
  took: 1,
  timed_out: false,
  _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
  hits: { hits: [] },
};
const createClient = () => elasticsearchServiceMock.createScopedClusterClient().asCurrentUser;

describe('getRecentQueries', () => {
  it('requests only list fields, capped at 25, without counting hits', async () => {
    const client = createClient();
    client.search.mockResolvedValue(empty);
    await expect(getRecentQueries(client, request, signal)).resolves.toEqual([]);
    expect(client.search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: QUERY_LOGS_INDEX,
        size: 25,
        track_total_hits: false,
        allow_partial_search_results: false,
        _source: false,
        docvalue_fields: [
          { field: '@timestamp', format: 'epoch_millis' },
          'elasticsearch.querylog.took_millis',
          'elasticsearch.querylog.type',
          'elasticsearch.querylog.indices',
          'elasticsearch.cluster.name',
          'elasticsearch.cluster.uuid',
          'apikey.name',
          'user.name',
        ],
        sort: [{ '@timestamp': 'desc' }],
        query: {
          bool: {
            filter: [{ range: { '@timestamp': { gte: 123, lt: request.to } } }],
            must_not: [QUERY_LOGS_SELF_SEARCH, BACKGROUND_FILTER],
            should: [{ bool: { filter: PROBLEM_FILTER, _name: 'problem' } }],
            minimum_should_match: 0,
          },
        },
      }),
      { signal, opaqueId: QUERY_LOGS_OPAQUE_ID }
    );
  });

  it('combines the filters before sorting by duration with newest first for ties', async () => {
    const client = createClient();
    client.search.mockResolvedValue(empty);
    await getRecentQueries(
      client,
      {
        ...request,
        clusterUuid: 'a',
        problem: 'any',
        slowOnly: true,
        queryType: 'esql',
        sortField: 'duration',
        sortDirection: 'asc',
      },
      signal
    );
    expect(client.search.mock.calls[0][0]).toMatchObject({
      query: {
        bool: {
          filter: [
            { range: { '@timestamp': { gte: 123, lt: request.to } } },
            { term: { 'elasticsearch.cluster.uuid': 'a' } },
            SLOW_FILTER,
            { term: { 'elasticsearch.querylog.type': 'esql' } },
          ],
          should: [{ bool: { filter: PROBLEM_FILTER, _name: 'problem' } }],
          minimum_should_match: 1,
        },
      },
      sort: [
        { 'elasticsearch.querylog.took_millis': { order: 'asc', missing: '_last' } },
        { '@timestamp': 'desc' },
      ],
    });
  });

  it.each(['failed', 'timedOut', 'partial'] as const)(
    'requires and labels %s matches when including background activity',
    async (problem) => {
      const client = createClient();
      client.search.mockResolvedValue({
        ...empty,
        hits: { hits: [{ _index: 'one', _id: 'id', matched_queries: ['problem'] }] },
      });
      const rows = await getRecentQueries(
        client,
        { ...request, includeBackground: true, problem },
        signal
      );
      expect(rows[0].problem).toBe(true);
      expect(client.search.mock.calls[0][0]?.query?.bool).toMatchObject({
        must_not: [QUERY_LOGS_SELF_SEARCH],
        should: [{ bool: { filter: PROBLEM_FILTERS[problem], _name: 'problem' } }],
        minimum_should_match: 1,
      });
    }
  );

  it('projects only row data, preserves zeroes and distinguishes identical IDs in different indices', async () => {
    const client = createClient();
    client.search.mockResolvedValue({
      ...empty,
      hits: {
        hits: [
          {
            _index: 'one',
            _id: 'same',
            matched_queries: ['problem'],
            fields: {
              '@timestamp': ['123'],
              'elasticsearch.querylog.took_millis': [0],
              'elasticsearch.querylog.type': ['dsl'],
              'elasticsearch.querylog.indices': ['logs', 'metrics'],
              'apikey.name': ['key'],
              'user.name': ['owner'],
              'elasticsearch.cluster.name': ['Production'],
              'elasticsearch.querylog.query': ['private'],
              'error.message': ['private'],
            },
          },
          {
            _index: 'two',
            _id: 'same',
            fields: {
              'user.name': ['owner'],
              'elasticsearch.cluster.uuid': ['uuid'],
              'elasticsearch.querylog.indices': [''],
            },
          },
          { _index: 'two', _id: 'other' },
        ],
      },
    });
    const rows = await getRecentQueries(client, request, signal);
    expect(rows[0]).toEqual({
      id: expect.any(String),
      timestamp: 123,
      duration: 0,
      queryType: 'dsl',
      indices: ['logs', 'metrics'],
      cluster: 'Production',
      userOrApiKey: 'key',
      problem: true,
    });
    expect(JSON.parse(Buffer.from(rows[0].id, 'base64url').toString())).toEqual(['one', 'same']);
    expect(rows[1].id).not.toBe(rows[0].id);
    expect(rows[1]).toMatchObject({
      userOrApiKey: 'owner',
      cluster: 'uuid',
      indices: [],
      problem: false,
    });
    expect(rows[2]).toEqual({ id: expect.any(String), indices: [], problem: false });
  });

  it('sends the source filter for one API key or user', async () => {
    const client = createClient();
    client.search.mockResolvedValue(empty);
    await getRecentQueries(
      client,
      { ...request, source: 'reports', sourceKind: 'apiKey', sourceOwner: 'Alice' },
      signal
    );
    expect(client.search.mock.calls[0][0]).toMatchObject({ size: 25 });
    expect(client.search.mock.calls[0][0]?.query?.bool?.filter).toContainEqual({
      bool: {
        filter: [{ term: { 'apikey.name': 'reports' } }, { term: { 'user.name': 'Alice' } }],
      },
    });
    await getRecentQueries(client, { ...request, source: 'reports', sourceKind: 'apiKey' }, signal);
    expect(client.search.mock.calls[1][0]?.query?.bool?.filter).toContainEqual({
      bool: {
        filter: [{ term: { 'apikey.name': 'reports' } }],
        must_not: [{ exists: { field: 'user.name' } }],
      },
    });
    await getRecentQueries(client, { ...request, source: 'Alice', sourceKind: 'user' }, signal);
    expect(client.search.mock.calls[2][0]?.query?.bool?.filter).toContainEqual({
      bool: {
        filter: [{ term: { 'user.name': 'Alice' } }],
        must_not: [{ term: { 'auth.type': 'API_KEY' } }, { exists: { field: 'apikey.id' } }],
      },
    });
  });

  it('rejects incomplete results', async () => {
    const client = createClient();
    client.search.mockResolvedValue({ ...empty, timed_out: true });
    await expect(getRecentQueries(client, request, signal)).rejects.toThrow('Incomplete');
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { errors, type DiagnosticResult } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core/server';
import { SOURCES_TYPES } from '@kbn/esql-types';
import { EsqlService } from './esql_service';

const makeClient = (resolveIndexMock: jest.Mock) =>
  ({ indices: { resolveIndex: resolveIndexMock } }) as unknown as ElasticsearchClient;

const emptyResponse = { indices: [], aliases: [], data_streams: [] };

describe('EsqlService.getAllIndices', () => {
  it('passes filter_path to limit response payload on both resolveIndex calls', async () => {
    const resolveIndex = jest.fn().mockResolvedValue(emptyResponse);
    const service = new EsqlService({ client: makeClient(resolveIndex) });

    await service.getAllIndices('local');

    expect(resolveIndex).toHaveBeenCalledTimes(2);
    expect(resolveIndex).toHaveBeenCalledWith(
      expect.objectContaining({
        expand_wildcards: 'all',
        filter_path: ['indices.name', 'indices.mode'],
      }),
      { signal: undefined }
    );
    expect(resolveIndex).toHaveBeenCalledWith(
      expect.objectContaining({
        expand_wildcards: 'open',
        filter_path: [
          'indices.name',
          'indices.mode',
          'aliases.name',
          'data_streams.name',
          'data_streams.backing_indices',
        ],
      }),
      { signal: undefined }
    );
  });

  it('correctly identifies time_series data streams via the hidden backing index mode map', async () => {
    const resolveIndex = jest
      .fn()
      .mockResolvedValueOnce({
        indices: [
          { name: '.ds-metrics-001', mode: 'time_series' },
          { name: 'logs-000001', mode: undefined },
        ],
        aliases: [],
        data_streams: [],
      })
      .mockResolvedValueOnce({
        indices: [],
        aliases: [],
        data_streams: [
          { name: 'metrics', backing_indices: ['.ds-metrics-001'] },
          { name: 'logs', backing_indices: ['logs-000001'] },
        ],
      });

    const service = new EsqlService({ client: makeClient(resolveIndex) });
    const result = await service.getAllIndices('local');

    expect(result.find((r) => r.name === 'metrics')?.type).toBe(SOURCES_TYPES.TIMESERIES);
    expect(result.find((r) => r.name === 'logs')?.type).toBe(SOURCES_TYPES.DATA_STREAM);
  });

  it('forwards projectRouting to both resolveIndex calls when provided', async () => {
    const resolveIndex = jest.fn().mockResolvedValue(emptyResponse);
    const service = new EsqlService({ client: makeClient(resolveIndex) });

    await service.getAllIndices('local', 'my-project');

    expect(resolveIndex).toHaveBeenCalledTimes(2);
    expect(resolveIndex).toHaveBeenCalledWith(
      expect.objectContaining({ project_routing: 'my-project' }),
      { signal: undefined }
    );
    expect(resolveIndex).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ project_routing: 'my-project' }),
      { signal: undefined }
    );
  });

  it('forwards the abort signal to both resolveIndex calls when provided', async () => {
    const resolveIndex = jest.fn().mockResolvedValue(emptyResponse);
    const service = new EsqlService({ client: makeClient(resolveIndex) });
    const signal = new AbortController().signal;

    await service.getAllIndices('local', undefined, signal);

    expect(resolveIndex).toHaveBeenCalledTimes(2);
    expect(resolveIndex).toHaveBeenNthCalledWith(1, expect.anything(), { signal });
    expect(resolveIndex).toHaveBeenNthCalledWith(2, expect.anything(), { signal });
  });

  it('queries remote clusters when scope is all', async () => {
    const resolveIndex = jest.fn().mockResolvedValue(emptyResponse);
    const service = new EsqlService({ client: makeClient(resolveIndex) });

    await service.getAllIndices('all');

    expect(resolveIndex).toHaveBeenCalledWith(expect.objectContaining({ name: ['*', '*:*'] }), {
      signal: undefined,
    });
  });
});

describe('EsqlService.getSourcesByName', () => {
  const responseError = (statusCode: number) =>
    new errors.ResponseError({
      statusCode,
      body: {},
      warnings: [],
      headers: {},
      meta: {} as DiagnosticResult['meta'],
    });

  it('resolves the given names without expanding to any other source', async () => {
    const resolveIndex = jest.fn().mockResolvedValue({
      indices: [{ name: 'logs' }],
      aliases: [{ name: 'my-alias' }],
      data_streams: [{ name: 'metrics' }],
    });
    const service = new EsqlService({ client: makeClient(resolveIndex) });

    const sources = await service.getSourcesByName(['logs', 'my-alias', 'metrics', 'missing']);

    expect(resolveIndex).toHaveBeenCalledTimes(1);
    expect(resolveIndex).toHaveBeenCalledWith(
      expect.objectContaining({
        name: ['logs', 'my-alias', 'metrics', 'missing'],
        ignore_unavailable: true,
      }),
      { signal: undefined }
    );
    expect(sources).toEqual([
      { name: 'logs', type: SOURCES_TYPES.INDEX, hidden: false },
      { name: 'my-alias', type: SOURCES_TYPES.ALIAS, hidden: false },
      { name: 'metrics', type: SOURCES_TYPES.DATA_STREAM, hidden: false },
    ]);
  });

  it.each(['*', 'logs-*', '*:logs', 'remote:*', '-logs', '_all', 'remote:_all', '.', '..', ''])(
    'does not look up the name "%s"',
    async (name) => {
      const resolveIndex = jest.fn().mockResolvedValue(emptyResponse);
      const service = new EsqlService({ client: makeClient(resolveIndex) });

      await service.getSourcesByName([name], { scope: 'all' });

      expect(resolveIndex).not.toHaveBeenCalled();
    }
  );

  it('asks for a name once', async () => {
    const resolveIndex = jest.fn().mockResolvedValue(emptyResponse);
    const service = new EsqlService({ client: makeClient(resolveIndex) });

    await service.getSourcesByName(['logs', 'logs']);

    expect(resolveIndex).toHaveBeenCalledWith(expect.objectContaining({ name: ['logs'] }), {
      signal: undefined,
    });
  });

  it('does not look up remote names when the scope is local', async () => {
    const resolveIndex = jest.fn().mockResolvedValue(emptyResponse);
    const service = new EsqlService({ client: makeClient(resolveIndex) });

    await service.getSourcesByName(['logs', 'remote:logs']);

    expect(resolveIndex).toHaveBeenCalledTimes(1);
    expect(resolveIndex).toHaveBeenCalledWith(expect.objectContaining({ name: ['logs'] }), {
      signal: undefined,
    });
  });

  it.each([
    ['an unknown remote cluster', 'unknown:logs', 404],
    ['an invalid name', '_invalid', 400],
    ['a name the user may not resolve', ':logs', 403],
  ])('keeps the other sources when the request has %s', async (_, rejectedName, statusCode) => {
    const resolveIndex = jest.fn(async ({ name }: { name: string[] }) => {
      if (name.includes(rejectedName)) throw responseError(statusCode);
      return { indices: name.map((indexName) => ({ name: indexName })) };
    });
    const service = new EsqlService({ client: makeClient(resolveIndex) });

    const sources = await service.getSourcesByName(['logs', rejectedName, 'remote:logs'], {
      scope: 'all',
    });

    expect(resolveIndex.mock.calls.map(([{ name }]) => name)).toEqual([
      ['logs', rejectedName, 'remote:logs'],
      ['logs'],
      [rejectedName],
      ['remote:logs'],
    ]);
    expect(sources.map(({ name }) => name)).toEqual(['logs', 'remote:logs']);
  });

  it.each([
    ['a failed request', new Error('boom')],
    ['an Elasticsearch error that is not about a name', responseError(503)],
  ])('propagates %s', async (_, error) => {
    const resolveIndex = jest.fn().mockRejectedValue(error);
    const service = new EsqlService({ client: makeClient(resolveIndex) });

    await expect(service.getSourcesByName(['logs', 'metrics'])).rejects.toBe(error);
    expect(resolveIndex).toHaveBeenCalledTimes(1);
  });

  it('leaves out closed indices', async () => {
    const resolveIndex = jest.fn().mockResolvedValue({
      indices: [
        { name: 'open', attributes: ['open'] },
        { name: 'closed', attributes: ['closed'] },
      ],
    });
    const service = new EsqlService({ client: makeClient(resolveIndex) });

    const sources = await service.getSourcesByName(['open', 'closed']);

    expect(sources.map(({ name }) => name)).toEqual(['open']);
  });

  it('splits long lists of names over several requests', async () => {
    const resolveIndex = jest.fn().mockResolvedValue(emptyResponse);
    const service = new EsqlService({ client: makeClient(resolveIndex) });
    const names = Array.from({ length: 100 }, (_, i) => `${'a'.repeat(100)}-${i}`);

    await service.getSourcesByName(names);

    const requestedNames = resolveIndex.mock.calls.map(([{ name }]) => name as string[]);
    expect(requestedNames.length).toBeGreaterThan(1);
    expect(requestedNames.flat()).toEqual(names);
    for (const group of requestedNames) {
      expect(encodeURIComponent(group.join(',')).length).toBeLessThanOrEqual(2500);
    }
  });

  it('sizes the requests by the URL-encoded length of the names', async () => {
    const resolveIndex = jest.fn().mockResolvedValue(emptyResponse);
    const service = new EsqlService({ client: makeClient(resolveIndex) });
    // 1000 characters in total, which take about 9000 once encoded.
    const names = Array.from({ length: 10 }, (_, i) => `${'日'.repeat(99)}${i}`);

    await service.getSourcesByName(names);

    const requestedNames = resolveIndex.mock.calls.map(([{ name }]) => name as string[]);
    expect(requestedNames.length).toBeGreaterThan(1);
    for (const group of requestedNames) {
      expect(encodeURIComponent(group.join(',')).length).toBeLessThanOrEqual(2500);
    }
  });

  it('forwards the project routing and the abort signal', async () => {
    const resolveIndex = jest.fn().mockResolvedValue(emptyResponse);
    const service = new EsqlService({ client: makeClient(resolveIndex) });
    const { signal } = new AbortController();

    await service.getSourcesByName(['logs'], { projectRouting: '_alias:_origin', signal });

    expect(resolveIndex).toHaveBeenCalledWith(
      expect.objectContaining({ project_routing: '_alias:_origin' }),
      { signal }
    );
  });
});

describe('EsqlService ES|QL views', () => {
  const makeViewsClient = (getView: jest.Mock) =>
    ({ esql: { getView } }) as unknown as ElasticsearchClient;

  it('gets all views through the generated Elasticsearch client', async () => {
    const response = {
      views: [{ name: 'my-view', query: 'FROM logs-*', description: 'Logs' }],
    };
    const getView = jest.fn().mockResolvedValue(response);
    const service = new EsqlService({ client: makeViewsClient(getView) });

    await expect(service.getViews()).resolves.toEqual(response);
    expect(getView).toHaveBeenCalledWith();
  });

  it('propagates Elasticsearch errors', async () => {
    const error = new Error('Elasticsearch unavailable');
    const getView = jest.fn().mockRejectedValue(error);
    const service = new EsqlService({ client: makeViewsClient(getView) });

    await expect(service.getViews()).rejects.toBe(error);
  });
});

describe('EsqlService.getColumns', () => {
  it('describes the query and returns one field per described column', async () => {
    const query = jest.fn().mockResolvedValue({
      columns: [
        { name: 'name', type: 'keyword' },
        { name: 'type', type: 'keyword' },
        { name: 'role', type: 'keyword' },
      ],
      values: [
        ['bytes', 'long', 'numeric'],
        ['count', 'long', null],
      ],
    });
    const service = new EsqlService({
      client: { esql: { query } } as unknown as ElasticsearchClient,
    });

    await expect(
      service.getColumns('FROM logs | STATS count = COUNT(*) BY bytes // by size')
    ).resolves.toEqual([
      { name: 'bytes', type: 'long', hasConflict: false, userDefined: false },
      { name: 'count', type: 'long', hasConflict: false, userDefined: false },
    ]);
    expect(query).toHaveBeenCalledWith({
      query: 'FROM logs | STATS count = COUNT(*) BY bytes // by size\n| DESCRIBE',
      format: 'json',
    });
  });
});

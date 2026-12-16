/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IRouter, PluginInitializerContext } from '@kbn/core/server';
import { SOURCE_INFO_ROUTE } from '@kbn/esql-types';
import { fixESQLQueryWithVariables, parseTimeFieldFromESQLQuery } from '@kbn/esql-utils';
import { buildEsQuery } from '@kbn/es-query';
import { getTime } from '@kbn/data-plugin/common';
import { registerGetSourceInfoRoute } from './get_source_info';
import { recordRouteFailure } from '../metrics';

jest.mock('../metrics', () => ({
  ...jest.requireActual('../metrics'),
  recordRouteSuccess: jest.fn(),
  recordRouteFailure: jest.fn(),
}));

jest.mock('@kbn/esql-utils', () => ({
  ...jest.requireActual('@kbn/esql-utils'),
  getNamedParams: jest.fn().mockReturnValue([]),
  fixESQLQueryWithVariables: jest.fn((query: string) => query),
  parseTimeFieldFromESQLQuery: jest.fn().mockReturnValue(undefined),
}));

jest.mock('@kbn/es-query', () => ({
  buildEsQuery: jest.fn(),
  getTimeZoneFromSettings: jest.fn().mockReturnValue('UTC'),
}));

jest.mock('@kbn/data-plugin/common', () => ({
  getTime: jest.fn(),
  getEsQueryConfig: jest.fn().mockReturnValue({}),
}));

const DESCRIBE_COLUMNS = ['name', 'type', 'role', 'field', 'origin', 'original_types'].map(
  (name) => ({ name, type: 'keyword' })
);

const describeResponse = (...rows: Array<Array<string | string[] | null>>) => ({
  columns: DESCRIBE_COLUMNS,
  values: rows,
});

const messageRow = ['message', 'keyword', 'attribute', 'message', 'mapped', null];
const timestampRow = ['@timestamp', 'date', 'time', '@timestamp', 'mapped', null];
const messageColumn = {
  name: 'message',
  esType: 'keyword',
  columnMeta: { role: 'attribute', field: 'message', origin: 'mapped' },
};
const timestampColumn = {
  name: '@timestamp',
  esType: 'date',
  columnMeta: { role: 'time', field: '@timestamp', origin: 'mapped' },
};

function buildMocks() {
  const handler = jest.fn();
  const router = {
    post: jest.fn((_, h) => {
      handler.mockImplementation(h);
    }),
  };

  const errorLogger = { error: jest.fn(), debug: jest.fn() };
  const esqlQuery = jest.fn().mockResolvedValue(describeResponse(messageRow));
  const core = {
    elasticsearch: {
      client: {
        asCurrentUser: {
          esql: { query: esqlQuery },
        },
      },
    },
    uiSettings: {
      client: {
        get: jest.fn().mockResolvedValue('UTC'),
      },
    },
  };
  const requestHandlerContext = { core: Promise.resolve(core) };
  const response = {
    ok: jest.fn((r) => ({ status: 200, ...r })),
    badRequest: jest.fn((r) => ({ status: 400, ...r })),
    customError: jest.fn((r) => ({ status: r.statusCode, ...r })),
  };
  const context = { logger: { get: () => errorLogger } };

  return {
    router: router as unknown as IRouter,
    handler,
    requestHandlerContext,
    response,
    context: context as unknown as PluginInitializerContext,
    esqlQuery,
    errorLogger,
  };
}

describe('registerGetSourceInfoRoute', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (parseTimeFieldFromESQLQuery as jest.Mock).mockReset().mockReturnValue(undefined);
    (fixESQLQueryWithVariables as jest.Mock)
      .mockReset()
      .mockImplementation((query: string) => query);
  });

  it('registers a POST handler at the correct path', () => {
    const { router, context } = buildMocks();
    registerGetSourceInfoRoute(router, context);
    expect(router.post).toHaveBeenCalledWith(
      expect.objectContaining({ path: SOURCE_INFO_ROUTE }),
      expect.any(Function)
    );
  });

  it('appends | DESCRIBE and forwards project routing', async () => {
    const { router, handler, requestHandlerContext, response, context, esqlQuery } = buildMocks();
    registerGetSourceInfoRoute(router, context);

    await handler(
      requestHandlerContext,
      {
        body: {
          query: 'FROM logs-*',
          projectRouting: '_alias:*',
        },
      },
      response
    );

    expect(esqlQuery).toHaveBeenCalledWith({
      query: 'FROM logs-*\n| DESCRIBE',
      project_routing: '_alias:*',
      time_zone: 'UTC',
    });
    expect(response.ok).toHaveBeenCalledWith({ body: { columns: [messageColumn] } });
  });

  it('returns the original types of a column with a type conflict', async () => {
    const { router, handler, requestHandlerContext, response, context, esqlQuery } = buildMocks();
    esqlQuery.mockResolvedValueOnce(
      describeResponse(
        ['agent.id', 'unsupported', 'mixed', 'agent.id', 'mapped', ['keyword', 'text']],
        ['ip_range', 'unsupported', 'other', 'ip_range', 'mapped', 'ip_range']
      )
    );
    registerGetSourceInfoRoute(router, context);

    await handler(requestHandlerContext, { body: { query: 'FROM logs-*' } }, response);

    expect(response.ok).toHaveBeenCalledWith({
      body: {
        columns: [
          expect.objectContaining({ name: 'agent.id', originalTypes: ['keyword', 'text'] }),
          expect.objectContaining({ name: 'ip_range', originalTypes: ['ip_range'] }),
        ],
      },
    });
  });

  describe('time field', () => {
    const run = async (
      body: Record<string, unknown>,
      setup: (esqlQuery: jest.Mock) => void = () => {}
    ) => {
      const mocks = buildMocks();
      setup(mocks.esqlQuery);
      registerGetSourceInfoRoute(mocks.router, mocks.context);
      await mocks.handler(mocks.requestHandlerContext, { body }, mocks.response);
      return {
        queries: mocks.esqlQuery.mock.calls.map(([{ query }]) => query),
        body: mocks.response.ok.mock.calls[0]?.[0].body,
      };
    };

    it('is not resolved unless asked for', async () => {
      const { queries, body } = await run({ query: 'FROM logs-* | STATS COUNT(*)' });

      expect(queries).toEqual(['FROM logs-* | STATS COUNT(*)\n| DESCRIBE']);
      expect(body).not.toHaveProperty('timeField');
    });

    it('reads it from the schema of a query that is its source command alone', async () => {
      const { queries, body } = await run(
        { query: 'FROM logs-*', includeTimeField: true },
        (esqlQuery) => esqlQuery.mockResolvedValueOnce(describeResponse(timestampRow, messageRow))
      );

      expect(queries).toEqual(['FROM logs-*\n| DESCRIBE']);
      expect(body).toEqual({ columns: [timestampColumn, messageColumn], timeField: '@timestamp' });
    });

    it('answers null for a source without a time column', async () => {
      const { queries, body } = await run({ query: 'FROM logs-*', includeTimeField: true });

      expect(queries).toHaveLength(1);
      expect(body).toEqual({ columns: [messageColumn], timeField: null });
    });

    it('asks the sources of a query with a pipeline, as its schema can lack the column', async () => {
      const { queries, body } = await run(
        { query: 'FROM logs-* | STATS COUNT(*) BY message', includeTimeField: true },
        (esqlQuery) =>
          esqlQuery.mockImplementation(async ({ query }: { query: string }) =>
            describeResponse(query.includes('KEEP @timestamp') ? timestampRow : messageRow)
          )
      );

      expect(queries).toEqual([
        'SET unmapped_fields = "nullify"; FROM "logs-*" | KEEP @timestamp | DESCRIBE',
        'FROM logs-* | STATS COUNT(*) BY message\n| DESCRIBE',
      ]);
      expect(body).toEqual({ columns: [messageColumn], timeField: '@timestamp' });
    });

    it('returns the time field the query names without asking the sources', async () => {
      (parseTimeFieldFromESQLQuery as jest.Mock).mockReturnValue('event.created');

      const { queries, body } = await run({
        query: 'FROM logs-* | WHERE event.created >= ?_tstart',
        includeTimeField: true,
      });

      expect(queries).toHaveLength(1);
      expect(body.timeField).toBe('event.created');
    });

    it('still returns the time field of the sources when the pipeline is invalid', async () => {
      const { body } = await run(
        { query: 'FROM logs-* | WHERE', includeTimeField: true },
        (esqlQuery) =>
          esqlQuery.mockImplementation(async ({ query }: { query: string }) => {
            if (query.includes('KEEP @timestamp')) {
              return describeResponse(timestampRow);
            }
            throw Object.assign(new Error('mismatched input'), { meta: { statusCode: 400 } });
          })
      );

      expect(body).toEqual({
        columns: [],
        error: { statusCode: 400, message: 'mismatched input' },
        timeField: '@timestamp',
      });
    });

    it('resolves it from the query as the client has it, not with its variables replaced', async () => {
      (fixESQLQueryWithVariables as jest.Mock).mockReturnValue(
        'FROM logs-* | WHERE ??field >= ?_tstart'
      );
      (parseTimeFieldFromESQLQuery as jest.Mock).mockImplementation((query: string) =>
        query.includes('??field') ? '??field' : undefined
      );

      const { queries, body } = await run(
        { query: 'FROM logs-* | WHERE ?field >= ?_tstart', includeTimeField: true },
        (esqlQuery) =>
          esqlQuery.mockImplementation(async ({ query }: { query: string }) =>
            describeResponse(query.includes('KEEP @timestamp') ? timestampRow : messageRow)
          )
      );

      expect(queries).toEqual([
        'SET unmapped_fields = "nullify"; FROM "logs-*" | KEEP @timestamp | DESCRIBE',
        'FROM logs-* | WHERE ??field >= ?_tstart\n| DESCRIBE',
      ]);
      expect(body.timeField).toBe('@timestamp');
    });

    it('asks the sources when the query has a command the parser does not know', async () => {
      const { queries, body } = await run(
        { query: 'FROM logs-* | NEWCOMMAND message', includeTimeField: true },
        (esqlQuery) =>
          esqlQuery.mockImplementation(async ({ query }: { query: string }) =>
            describeResponse(query.includes('KEEP @timestamp') ? timestampRow : messageRow)
          )
      );

      expect(queries).toEqual([
        'SET unmapped_fields = "nullify"; FROM "logs-*" | KEEP @timestamp | DESCRIBE',
        'FROM logs-* | NEWCOMMAND message\n| DESCRIBE',
      ]);
      expect(body).toEqual({ columns: [messageColumn], timeField: '@timestamp' });
    });

    it('leaves the time field out when it needs a schema that failed', async () => {
      const { body } = await run({ query: 'FROM lo', includeTimeField: true }, (esqlQuery) =>
        esqlQuery.mockRejectedValueOnce(
          Object.assign(new Error('Unknown index [lo]'), { meta: { statusCode: 400 } })
        )
      );

      expect(body).toEqual({
        columns: [],
        error: { statusCode: 400, message: 'Unknown index [lo]' },
      });
    });
  });

  describe('dataset', () => {
    const run = async (
      body: Record<string, unknown>,
      setup: (esqlQuery: jest.Mock) => void = () => {}
    ) => {
      const mocks = buildMocks();
      // The source command alone has the time column, the whole query has not.
      mocks.esqlQuery.mockImplementation(async ({ query }: { query: string }) =>
        /\| (STATS|WHERE)/.test(query)
          ? describeResponse(messageRow)
          : describeResponse(timestampRow, messageRow)
      );
      setup(mocks.esqlQuery);
      registerGetSourceInfoRoute(mocks.router, mocks.context);
      await mocks.handler(mocks.requestHandlerContext, { body }, mocks.response);
      return {
        requests: mocks.esqlQuery.mock.calls.map(([request]) => request),
        queries: mocks.esqlQuery.mock.calls.map(([{ query }]) => query),
        body: mocks.response.ok.mock.calls[0]?.[0].body,
      };
    };
    const failQuery = (matches: (query: string) => boolean, statusCode = 400) => {
      return (esqlQuery: jest.Mock) => {
        const answer = esqlQuery.getMockImplementation();
        esqlQuery.mockImplementation(async (request: { query: string }) => {
          if (matches(request.query)) {
            throw Object.assign(new Error('failed'), { meta: { statusCode } });
          }
          return answer?.(request);
        });
      };
    };

    it('is not resolved unless asked for', async () => {
      const { queries, body } = await run({ query: 'FROM logs-* | STATS COUNT(*) BY message' });

      expect(queries).toHaveLength(1);
      expect(body).not.toHaveProperty('datasetColumns');
    });

    it('describes the source command alone, next to the query', async () => {
      const { queries, body } = await run({
        query: 'FROM logs-* | STATS COUNT(*) BY message',
        includeDataset: true,
      });

      expect(queries).toEqual([
        'FROM logs-*\n| DESCRIBE',
        'FROM logs-* | STATS COUNT(*) BY message\n| DESCRIBE',
      ]);
      expect(body).toEqual({
        columns: [messageColumn],
        datasetColumns: [timestampColumn, messageColumn],
      });
    });

    it('reads the time field from the dataset instead of asking the sources', async () => {
      const { queries, body } = await run({
        query: 'FROM logs-* | STATS COUNT(*) BY message',
        includeDataset: true,
        includeTimeField: true,
      });

      expect(queries).toHaveLength(2);
      expect(queries).not.toContain(
        'SET unmapped_fields = "nullify"; FROM "logs-*" | KEEP @timestamp | DESCRIBE'
      );
      expect(body.timeField).toBe('@timestamp');
    });

    it('answers null for a dataset without a time column', async () => {
      const { body } = await run(
        {
          query: 'FROM logs-* | STATS COUNT(*) BY message',
          includeDataset: true,
          includeTimeField: true,
        },
        (esqlQuery) => esqlQuery.mockResolvedValue(describeResponse(messageRow))
      );

      expect(body).toEqual({
        columns: [messageColumn],
        datasetColumns: [messageColumn],
        timeField: null,
      });
    });

    it('answers a query that is its source command alone with its own columns', async () => {
      const { queries, body } = await run({
        query: 'FROM logs-* // all of it',
        includeDataset: true,
        includeTimeField: true,
      });

      expect(queries).toHaveLength(1);
      expect(body).toEqual({
        columns: [timestampColumn, messageColumn],
        datasetColumns: [timestampColumn, messageColumn],
        timeField: '@timestamp',
      });
    });

    it('describes the dataset with the routing the query sets and without its time filter', async () => {
      (parseTimeFieldFromESQLQuery as jest.Mock).mockReturnValue(undefined);
      (buildEsQuery as jest.Mock).mockReturnValue({ bool: {} });
      (getTime as jest.Mock).mockReturnValue({ range: {} });

      const { requests } = await run({
        query: 'SET project_routing = "_alias:project-a"; FROM logs-* | STATS COUNT(*) BY message',
        projectRouting: '_alias:picker',
        timeRange: { from: 'now-15m', to: 'now' },
        timeFieldName: '@timestamp',
        includeDataset: true,
      });

      expect(requests[0]).toEqual({
        query: 'FROM logs-*\n| DESCRIBE',
        project_routing: '_alias:project-a',
        time_zone: 'UTC',
      });
      expect(requests[1]).toEqual(
        expect.objectContaining({ project_routing: '_alias:picker', filter: { bool: {} } })
      );
    });

    it('still asks every source of a query with subqueries for the time field', async () => {
      const { queries, body } = await run(
        {
          query: 'FROM (FROM logs-a), (FROM logs-b) | STATS COUNT(*) BY message',
          includeDataset: true,
          includeTimeField: true,
        },
        (esqlQuery) => {
          const answer = esqlQuery.getMockImplementation();
          esqlQuery.mockImplementation(async (request: { query: string }) =>
            request.query.includes('KEEP @timestamp')
              ? describeResponse(timestampRow)
              : answer?.(request)
          );
        }
      );

      expect(queries).toEqual([
        'FROM (FROM logs-a), (FROM logs-b)\n| DESCRIBE',
        'SET unmapped_fields = "nullify"; FROM "logs-a" | KEEP @timestamp | DESCRIBE',
        'SET unmapped_fields = "nullify"; FROM "logs-b" | KEEP @timestamp | DESCRIBE',
        'FROM (FROM logs-a), (FROM logs-b) | STATS COUNT(*) BY message\n| DESCRIBE',
      ]);
      expect(body.timeField).toBe('@timestamp');
      expect(body.datasetColumns).toEqual([timestampColumn, messageColumn]);
    });

    it('returns the dataset and its time field for a query with an invalid pipeline', async () => {
      const { body } = await run(
        { query: 'FROM logs-* | WHERE', includeDataset: true, includeTimeField: true },
        failQuery((query) => query.includes('WHERE'))
      );

      expect(body).toEqual({
        columns: [],
        error: { statusCode: 400, message: 'failed' },
        datasetColumns: [timestampColumn, messageColumn],
        timeField: '@timestamp',
      });
    });

    it('leaves out the dataset and the time field when the dataset cannot be described', async () => {
      const { body } = await run(
        {
          query: 'FROM logs-* | STATS COUNT(*) BY message',
          includeDataset: true,
          includeTimeField: true,
        },
        failQuery((query) => query === 'FROM logs-*\n| DESCRIBE', 503)
      );

      expect(body).toEqual({ columns: [messageColumn] });
    });
  });

  describe('time filter', () => {
    const timeRange = { from: 'now-15m', to: 'now' };
    const timeFilter = { range: { '@timestamp': {} } };
    const dslFilter = { bool: { filter: [timeFilter] } };

    const run = async (body: Record<string, unknown>, timeFieldInQuery?: string) => {
      const { router, handler, requestHandlerContext, response, context, esqlQuery } = buildMocks();
      (parseTimeFieldFromESQLQuery as jest.Mock).mockReturnValue(timeFieldInQuery);
      (getTime as jest.Mock).mockReturnValue(timeFilter);
      (buildEsQuery as jest.Mock).mockReturnValue(dslFilter);
      registerGetSourceInfoRoute(router, context);
      await handler(requestHandlerContext, { body }, response);
      return esqlQuery;
    };

    it('filters on the given time field', async () => {
      const esqlQuery = await run({
        query: 'FROM logs-*',
        timeRange,
        timeFieldName: 'event.created',
      });

      expect(getTime).toHaveBeenCalledWith(undefined, timeRange, { fieldName: 'event.created' });
      expect(esqlQuery).toHaveBeenCalledWith(expect.objectContaining({ filter: dslFilter }));
    });

    it('filters on the time field found in the query when none is given', async () => {
      const esqlQuery = await run(
        { query: 'TS metrics-* | STATS SUM(bytes) BY TBUCKET(100)', timeRange },
        '@timestamp'
      );

      expect(getTime).toHaveBeenCalledWith(undefined, timeRange, { fieldName: '@timestamp' });
      expect(esqlQuery).toHaveBeenCalledWith(expect.objectContaining({ filter: dslFilter }));
    });

    it('prefers the given time field over the one found in the query', async () => {
      await run(
        {
          query: 'TS metrics-* | STATS SUM(bytes) BY TBUCKET(100)',
          timeRange,
          timeFieldName: 'event.created',
        },
        '@timestamp'
      );

      expect(getTime).toHaveBeenCalledWith(undefined, timeRange, { fieldName: 'event.created' });
    });

    it('does not filter a query without a time field when none is given', async () => {
      const esqlQuery = await run({ query: 'FROM logs-* | STATS COUNT(*) BY agent', timeRange });

      expect(getTime).not.toHaveBeenCalled();
      expect(esqlQuery).toHaveBeenCalledWith(
        expect.not.objectContaining({ filter: expect.anything() })
      );
    });

    it('does not look for a time field in the query without a time range', async () => {
      await run({ query: 'TS metrics-* | STATS SUM(bytes) BY TBUCKET(1 hour)' });

      expect(parseTimeFieldFromESQLQuery).not.toHaveBeenCalled();
      expect(getTime).not.toHaveBeenCalled();
    });
  });

  it('appends DESCRIBE on a new line so a trailing // comment cannot swallow it', async () => {
    const { router, handler, requestHandlerContext, response, context, esqlQuery } = buildMocks();
    registerGetSourceInfoRoute(router, context);

    await handler(
      requestHandlerContext,
      { body: { query: 'FROM logs-* // latest events' } },
      response
    );

    expect(esqlQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        query: 'FROM logs-* // latest events\n| DESCRIBE',
      })
    );
  });

  it('returns 400 for a query whose parenthesis nesting depth exceeds the limit', async () => {
    const { router, handler, requestHandlerContext, response, context, esqlQuery } = buildMocks();
    registerGetSourceInfoRoute(router, context);

    const depth = 51;
    const query = 'FROM a | WHERE ' + '('.repeat(depth) + '1' + ')'.repeat(depth);
    await handler(requestHandlerContext, { body: { query } }, response);

    expect(response.badRequest).toHaveBeenCalledWith(
      expect.objectContaining({ body: expect.stringContaining('nesting depth') })
    );
    expect(esqlQuery).not.toHaveBeenCalled();
  });

  it('logs DESCRIBE failures and does not return empty columns', async () => {
    const { router, handler, requestHandlerContext, response, context, esqlQuery, errorLogger } =
      buildMocks();
    esqlQuery.mockRejectedValueOnce(new Error('esql failed'));
    registerGetSourceInfoRoute(router, context);

    await handler(requestHandlerContext, { body: { query: 'FROM logs-*' } }, response);

    expect(errorLogger.error).toHaveBeenCalledWith(
      expect.stringContaining('Failed to fetch ES|QL source info columns'),
      expect.objectContaining({ tags: ['esql', 'source_info'] })
    );
    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 500,
      body: { message: 'esql failed' },
    });
    expect(response.ok).not.toHaveBeenCalled();
  });

  it('answers an invalid query with no columns and the error, without logging an error', async () => {
    const { router, handler, requestHandlerContext, response, context, esqlQuery, errorLogger } =
      buildMocks();
    esqlQuery.mockRejectedValueOnce(
      Object.assign(new Error('Unknown index [lo]'), { meta: { statusCode: 400 } })
    );
    registerGetSourceInfoRoute(router, context);

    await handler(requestHandlerContext, { body: { query: 'FROM lo' } }, response);

    expect(response.ok).toHaveBeenCalledWith({
      body: { columns: [], error: { statusCode: 400, message: 'Unknown index [lo]' } },
    });
    // The metric records the status actually returned, and why the query failed.
    expect(recordRouteFailure).toHaveBeenCalledWith('source_info', 200, { 'error.type': '400' });
    expect(response.customError).not.toHaveBeenCalled();
    expect(errorLogger.error).not.toHaveBeenCalled();
  });

  it('keeps errors that are not about the query as HTTP errors', async () => {
    const { router, handler, requestHandlerContext, response, context, esqlQuery } = buildMocks();
    esqlQuery.mockRejectedValueOnce(
      Object.assign(new Error('unauthorized'), { meta: { statusCode: 403 } })
    );
    registerGetSourceInfoRoute(router, context);

    await handler(requestHandlerContext, { body: { query: 'FROM logs-*' } }, response);

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 403,
      body: { message: 'unauthorized' },
    });
    expect(recordRouteFailure).toHaveBeenCalledWith('source_info', 403, { 'error.type': '403' });
    expect(response.ok).not.toHaveBeenCalled();
  });
});

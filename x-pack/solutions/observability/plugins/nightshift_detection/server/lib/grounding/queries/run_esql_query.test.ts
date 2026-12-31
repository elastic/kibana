/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-internal/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server/mocks';
import { runEsqlQuery } from './run_esql_query';

const logger = loggingSystemMock.createLogger();
const QUERY =
  'FROM logs | WHERE @timestamp >= "2026-12-01T10:00:00.000Z" AND @timestamp < "2026-12-01T10:30:00.000Z" | LIMIT 1';
const TABLE = { columns: [{ name: 'message', type: 'keyword' }], values: [['boom']] };

type TestClient = ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;

const createClient = (): TestClient => elasticsearchServiceMock.createElasticsearchClient();

const run = (esClient: TestClient, params: Partial<Parameters<typeof runEsqlQuery>[0]> = {}) =>
  runEsqlQuery({ esClient, logger, toQuery: () => QUERY, label: 'test query', ...params });

describe('runEsqlQuery', () => {
  it('returns the table of a complete response, and refuses partial results from Elasticsearch', async () => {
    const esClient = createClient();
    esClient.esql.query.mockResolvedValue(TABLE as never);

    expect(await run(esClient)).toEqual({ result: 'read', table: TABLE, partial: false });
    expect(esClient.esql.query).toHaveBeenCalledWith(
      expect.objectContaining({ query: QUERY, allow_partial_results: false }),
      expect.anything()
    );
  });

  it('returns the data of a response marked partial, flagged, without the flag in the table', async () => {
    const esClient = createClient();
    esClient.esql.query.mockResolvedValue({ ...TABLE, is_partial: true } as never);

    expect(await run(esClient)).toEqual({ result: 'read', table: TABLE, partial: true });
  });

  it('turns a failed query into a result that carries the error type', async () => {
    const esClient = createClient();
    esClient.esql.query.mockRejectedValue(
      new errors.ResponseError({
        statusCode: 400,
        body: { error: { type: 'verification_exception', reason: 'Unknown column [x]' } },
        headers: {},
        warnings: [],
        meta: {} as never,
      })
    );

    expect(await run(esClient)).toMatchObject({
      result: 'error',
      reason: 'query_failed',
      errorType: 'verification_exception',
    });
  });

  it.each([
    ['no time filter', 'FROM logs | LIMIT 0'],
    ['only a start', 'FROM logs | WHERE @timestamp >= "2026-12-01T10:00:00.000Z" | LIMIT 1'],
    ['only an end', 'FROM logs | WHERE @timestamp < "2026-12-01T10:30:00.000Z" | LIMIT 1'],
    [
      'a range that comes after the lines are cut',
      'FROM logs | LIMIT 1 | WHERE @timestamp >= "2026-12-01T10:00:00.000Z" AND @timestamp < "2026-12-01T10:30:00.000Z"',
    ],
    [
      'bounds joined by OR',
      'FROM logs | WHERE @timestamp >= "2026-12-01T10:00:00.000Z" OR @timestamp < "2026-12-01T10:30:00.000Z" | LIMIT 1',
    ],
    [
      'a range that is only text in a filter',
      'FROM logs | WHERE message == "@timestamp >= 1 AND @timestamp < 2" | LIMIT 1',
    ],
  ])('does not send a query with %s', async (_, query) => {
    const esClient = createClient();

    expect(await run(esClient, { toQuery: () => query })).toMatchObject({
      result: 'error',
      reason: 'query_failed',
      message: expect.stringContaining('no start and end on @timestamp'),
    });
    expect(esClient.esql.query).not.toHaveBeenCalled();
  });

  it('cuts a long error message', async () => {
    const esClient = createClient();
    esClient.esql.query.mockRejectedValue(new Error('x'.repeat(5_000)));

    expect(await run(esClient)).toMatchObject({
      reason: 'query_failed',
      message: 'x'.repeat(500),
    });
  });

  it('turns a throw while building the query into a failed query, not a throw', async () => {
    const esClient = createClient();

    expect(
      await run(esClient, {
        toQuery: () => {
          throw new Error('syntax error');
        },
      })
    ).toMatchObject({ result: 'error', reason: 'query_failed', message: 'syntax error' });
    expect(esClient.esql.query).not.toHaveBeenCalled();
  });

  it('reports a timeout when the deadline passes before Elasticsearch answers', async () => {
    const esClient = createClient();
    esClient.esql.query.mockImplementation(
      ((_params: object, options?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => reject(new Error('socket closed')));
        })) as never
    );

    jest.useFakeTimers();
    try {
      const outcome = run(esClient);
      jest.advanceTimersByTime(20_000);
      expect(await outcome).toMatchObject({
        result: 'error',
        reason: 'timeout',
        message: 'test query exceeded 20000 ms',
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('stops a query in flight when the run is cancelled, and reports an abort', async () => {
    const esClient = createClient();
    const caller = new AbortController();
    esClient.esql.query.mockImplementation(
      ((_params: object, options?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => reject(new Error('socket closed')));
          caller.abort();
        })) as never
    );

    expect(await run(esClient, { abortSignal: caller.signal })).toMatchObject({
      result: 'error',
      reason: 'aborted',
    });
  });

  it('reports an abort, and sends nothing when the run was already cancelled', async () => {
    const esClient = createClient();
    const cancelled = new AbortController();
    cancelled.abort();

    expect(await run(esClient, { abortSignal: cancelled.signal })).toMatchObject({
      result: 'error',
      reason: 'aborted',
    });
    expect(esClient.esql.query).not.toHaveBeenCalled();
  });
});

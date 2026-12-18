/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Readable } from 'stream';
import { firstValueFrom } from 'rxjs';
import { errors } from '@elastic/elasticsearch';
import type { SearchStrategyDependencies } from '../../types';
import { KbnSearchError } from '../../report_search_error';
import { esqlStreamSearchStrategyProvider } from './esql_stream_search_strategy';

describe('ES|QL stream search strategy', () => {
  const mockRequest = jest.fn();
  const mockLogger: any = { debug: jest.fn(), error: jest.fn(), warn: jest.fn() };
  const mockDeps = {
    esClient: { asCurrentUser: { transport: { request: mockRequest } } },
  } as unknown as SearchStrategyDependencies;
  const strategy = esqlStreamSearchStrategyProvider(mockLogger);

  beforeEach(() => mockRequest.mockReset());

  it('requests an NDJSON stream and returns the untouched stream as rawResponse', async () => {
    const stream = Readable.from(['{"columns":[]}\n']);
    mockRequest.mockResolvedValueOnce({ body: stream, meta: {} });
    const abortSignal = new AbortController().signal;

    const response = await firstValueFrom(
      strategy.search(
        { params: { query: 'FROM logs', dropNullColumns: true } },
        { abortSignal },
        mockDeps
      )
    );

    expect(response.rawResponse).toBe(stream);
    expect(response.isRunning).toBe(false);
    const [params, options] = mockRequest.mock.calls[0];
    expect(params).toEqual({
      method: 'POST',
      path: '/_query/stream',
      querystring: { drop_null_columns: true },
      body: { query: 'FROM logs' },
    });
    expect(options).toMatchObject({
      signal: abortSignal,
      meta: true,
      maxRetries: 0,
      headers: { accept: 'application/x-ndjson', 'accept-encoding': 'identity' },
    });
    expect(options.asStream).toBeTruthy();
  });

  it('throws a 400 when params are missing', () => {
    expect(() => strategy.search({}, {}, mockDeps)).toThrow(KbnSearchError);
  });

  it('wraps Elasticsearch errors as KbnSearchError', async () => {
    mockRequest.mockRejectedValueOnce(
      new errors.ResponseError({
        statusCode: 400,
        body: { error: { type: 'parsing_exception', reason: 'bad query' } },
        headers: {},
        warnings: [],
        meta: {} as any,
      })
    );

    await expect(
      firstValueFrom(strategy.search({ params: { query: 'nope' } }, {}, mockDeps))
    ).rejects.toBeInstanceOf(KbnSearchError);
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { firstValueFrom, lastValueFrom, tap, toArray } from 'rxjs';
import { KbnServerError } from '@kbn/kibana-utils-plugin/server';
import { KbnSearchError } from '../../report_search_error';
import { errors } from '@elastic/elasticsearch';
import indexNotFoundException from '../../../../common/search/test_data/index_not_found_exception.json';
import xContentParseException from '../../../../common/search/test_data/x_content_parse_exception.json';
import type { SearchStrategyDependencies } from '../../types';
import { esqlAsyncSearchStrategyProvider } from './esql_async_search_strategy';
import { getMockSearchConfig } from '../../../../config.mock';

const mockAsyncResponse = {
  body: {
    id: 'foo',
    response: {
      _shards: {
        total: 10,
        failed: 1,
        skipped: 2,
        successful: 7,
      },
    },
  },
  headers: {
    'x-elasticsearch-async-id': 'foo',
    'x-elasticsearch-async-is-running': '?0',
  },
};

describe('ES|QL async search strategy', () => {
  const mockAsyncQuery = jest.fn();
  const mockAsyncQueryGet = jest.fn();
  const mockAsyncQueryDelete = jest.fn();
  const mockAsyncQueryStop = jest.fn();
  const mockWarn = jest.fn();
  const mockLogger: any = {
    debug: () => {},
    error: () => {},
    warn: mockWarn,
  };
  const mockDeps = {
    uiSettingsClient: {
      get: jest.fn(),
    },
    esClient: {
      asCurrentUser: {
        esql: {
          asyncQuery: mockAsyncQuery,
          asyncQueryGet: mockAsyncQueryGet,
          asyncQueryDelete: mockAsyncQueryDelete,
          asyncQueryStop: mockAsyncQueryStop,
        },
      },
    },
  } as unknown as SearchStrategyDependencies;

  const mockSearchConfig = getMockSearchConfig({});

  beforeEach(() => {
    mockAsyncQuery.mockClear();
    mockAsyncQueryGet.mockClear();
    mockAsyncQueryDelete.mockClear();
    mockAsyncQueryStop.mockClear();
    mockWarn.mockClear();
  });

  it('returns a strategy with `search and `cancel`', async () => {
    const esSearch = await esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);

    expect(typeof esSearch.search).toBe('function');
  });

  describe('search', () => {
    describe('no sessionId', () => {
      it('makes a POST request with params when no ID provided', async () => {
        mockAsyncQuery.mockResolvedValueOnce(mockAsyncResponse);

        const esSearch = await esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);
        const params = {
          query: 'from logs* | limit 10',
        };
        await esSearch
          .search(
            {
              id: undefined,
              params,
            },
            {},
            mockDeps
          )
          .toPromise();

        expect(mockAsyncQuery).toHaveBeenCalled();
        const request = mockAsyncQuery.mock.calls[0][0];
        expect(request.query).toEqual(params.query);
        expect(request).toHaveProperty('keep_alive', '60000ms');
      });

      it('makes a GET request to async search with ID', async () => {
        mockAsyncQueryGet.mockResolvedValueOnce(mockAsyncResponse);

        const params = {
          query: 'from logs* | limit 10',
        };
        const esSearch = await esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);

        await esSearch.search({ id: 'foo', params }, {}, mockDeps).toPromise();

        expect(mockAsyncQueryGet).toHaveBeenCalled();
        const request = mockAsyncQueryGet.mock.calls[0][0];
        expect(request.id).toBe('foo');
        expect(request).toHaveProperty('wait_for_completion_timeout');
        expect(request).toHaveProperty('keep_alive', '60000ms');
      });

      it('allows overriding keep_alive, and wait_for_completion_timeout via pollLength', async () => {
        mockAsyncQueryGet.mockResolvedValueOnce(mockAsyncResponse);

        const params = {
          query: 'from logs* | limit 10',
          keep_alive: '5m',
        };
        const esSearch = await esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);

        await esSearch.search({ id: 'foo', params }, { pollLength: '10s' }, mockDeps).toPromise();

        expect(mockAsyncQueryGet).toHaveBeenCalled();
        const request = mockAsyncQueryGet.mock.calls[0][0];
        expect(request.id).toBe('foo');
        expect(request).toHaveProperty('wait_for_completion_timeout', '10s');
        expect(request).toHaveProperty('keep_alive', '5m');
      });

      it('sets transport options on POST requests', async () => {
        const transportOptions = { maxRetries: 1 };
        mockAsyncQuery.mockResolvedValueOnce(mockAsyncResponse);
        const params = { query: 'from logs' };
        const esSearch = esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);

        await firstValueFrom(
          esSearch.search({ params }, { transport: transportOptions }, mockDeps)
        );

        expect(mockAsyncQuery).toHaveBeenNthCalledWith(
          1,
          expect.objectContaining({
            keep_alive: '60000ms',
            wait_for_completion_timeout: '100ms',
            keep_on_completion: false,
            query: 'from logs',
          }),
          expect.objectContaining({ maxRetries: 1, meta: true, signal: undefined })
        );
      });

      it('sets transport options on GET requests', async () => {
        mockAsyncQueryGet.mockResolvedValueOnce(mockAsyncResponse);
        const params = {
          query: 'from logs* | limit 10',
        };
        const esSearch = esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);

        await firstValueFrom(
          esSearch.search({ id: 'foo', params }, { transport: { maxRetries: 1 } }, mockDeps)
        );

        expect(mockAsyncQueryGet).toHaveBeenNthCalledWith(
          1,
          expect.objectContaining({
            id: 'foo',
            keep_alive: '60000ms',
            wait_for_completion_timeout: '2000ms',
          }),
          expect.objectContaining({ maxRetries: 1, meta: true, signal: undefined })
        );
      });

      it('sets wait_for_completion_timeout and keep_alive in the request', async () => {
        mockAsyncQuery.mockResolvedValueOnce(mockAsyncResponse);

        const params = {
          query: 'from logs* | limit 10',
        };
        const esSearch = await esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);

        await esSearch.search({ params }, {}, mockDeps).toPromise();

        expect(mockAsyncQuery).toHaveBeenCalled();
        const request = mockAsyncQuery.mock.calls[0][0];
        expect(request).toHaveProperty('wait_for_completion_timeout');
        expect(request).toHaveProperty('keep_alive');
      });

      it('calls asyncQueryStop with expected request and transport options when returnIntermediateResults is true', async () => {
        mockAsyncQueryStop.mockResolvedValueOnce(mockAsyncResponse);

        const id = 'FlBvQU5CS3BKVEdPcWM1V2lkYXNUbXccVmNhQl9wcWFRdG1WYzE4N2tsOFNNdzozNjMzOQ==';
        const params = { query: 'from logs* | limit 10' };
        const esSearch = await esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);
        const abortController = new AbortController();
        await esSearch
          .search(
            { id, params },
            {
              returnIntermediateResults: true,
              transport: { maxRetries: 1 },
              abortSignal: abortController.signal,
            },
            mockDeps
          )
          .toPromise();

        expect(mockAsyncQueryStop).toHaveBeenCalled();
        expect(mockAsyncQueryStop).toHaveBeenNthCalledWith(
          1,
          expect.objectContaining({ id }),
          expect.objectContaining({
            maxRetries: 1,
            signal: undefined,
            meta: true,
            asStream: undefined,
            requestTimeout: 10_000,
          })
        );
      });

      it('should delete when aborted', async () => {
        mockAsyncQuery.mockResolvedValueOnce({
          ...mockAsyncResponse,
          body: {
            ...mockAsyncResponse.body,
            is_running: true,
          },
        });

        const params = {
          query: 'from logs* | limit 10',
        };
        const esSearch = await esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);
        const abortController = new AbortController();
        const abortSignal = abortController.signal;

        // Abort after an incomplete first response is returned
        setTimeout(() => abortController.abort(), 100);

        let err: KbnServerError | undefined;
        try {
          await esSearch.search({ params }, { abortSignal }, mockDeps).toPromise();
        } catch (e) {
          err = e;
        }
        expect(mockAsyncQuery).toHaveBeenCalled();
        expect(err).not.toBeUndefined();
        expect(mockAsyncQuery).toHaveBeenCalled();
      });
    });

    describe('cancelOnAbort', () => {
      const params = { query: 'from logs* | limit 10' };
      const runningResponse = {
        ...mockAsyncResponse,
        body: { ...mockAsyncResponse.body, is_running: true },
      };

      it('deletes the query when aborted while polling', async () => {
        mockAsyncQuery.mockResolvedValueOnce(runningResponse);
        const esSearch = await esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);
        const abortController = new AbortController();

        const search$ = esSearch.search(
          { params },
          { abortSignal: abortController.signal, cancelOnAbort: true },
          mockDeps
        );
        // Abort once the first response says that the query is still running
        await expect(
          lastValueFrom(search$.pipe(tap(() => abortController.abort())))
        ).rejects.toThrow();

        expect(mockAsyncQueryGet).not.toHaveBeenCalled();
        expect(mockAsyncQueryDelete).toHaveBeenCalledTimes(1);
        expect(mockAsyncQueryDelete).toHaveBeenCalledWith({ id: 'foo' }, expect.anything());
      });

      it('deletes the query when aborted while it is being submitted', async () => {
        let resolveSubmit: (response: typeof runningResponse) => void = () => {};
        mockAsyncQuery.mockReturnValueOnce(
          new Promise((resolve) => {
            resolveSubmit = resolve;
          })
        );
        const esSearch = await esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);
        const abortController = new AbortController();

        const search = firstValueFrom(
          esSearch.search(
            { params },
            { abortSignal: abortController.signal, cancelOnAbort: true },
            mockDeps
          )
        );
        const aborted = expect(search).rejects.toThrow();
        await new Promise((resolve) => setTimeout(resolve, 0));
        // The submit is not aborted, as the id it returns is needed to delete the query
        expect(mockAsyncQuery).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ signal: undefined })
        );

        abortController.abort();
        await aborted;
        expect(mockAsyncQueryDelete).not.toHaveBeenCalled();

        resolveSubmit(runningResponse);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(mockAsyncQueryDelete).toHaveBeenCalledTimes(1);
        expect(mockAsyncQueryDelete).toHaveBeenCalledWith({ id: 'foo' }, expect.anything());
      });

      it('aborts the polling requests', async () => {
        mockAsyncQueryGet.mockResolvedValueOnce(mockAsyncResponse);
        const esSearch = await esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);
        const { signal } = new AbortController();

        await lastValueFrom(
          esSearch.search(
            { id: 'foo', params },
            { abortSignal: signal, cancelOnAbort: true },
            mockDeps
          )
        );

        expect(mockAsyncQueryGet).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ signal })
        );
      });

      it('keeps polling the query when aborted without it', async () => {
        mockAsyncQuery.mockResolvedValueOnce(runningResponse);
        mockAsyncQueryGet.mockResolvedValueOnce(mockAsyncResponse);
        const esSearch = await esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);
        const abortController = new AbortController();

        const responses = await lastValueFrom(
          esSearch.search({ params }, { abortSignal: abortController.signal }, mockDeps).pipe(
            tap(() => abortController.abort()),
            toArray()
          )
        );

        expect(responses).toHaveLength(2);
        expect(mockAsyncQueryGet).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ signal: undefined })
        );
        expect(mockAsyncQueryDelete).not.toHaveBeenCalled();
      });
    });

    describe('submitEsqlSearch', () => {
      const mockGetLicense = jest.fn();
      const depsWithLicensing = {
        ...mockDeps,
        licensing: { getLicense: mockGetLicense },
      } as unknown as SearchStrategyDependencies;

      beforeEach(() => {
        mockGetLicense.mockClear();
      });

      it('includes approximation param when license is enterprise and options.approximation is true', async () => {
        mockAsyncQuery.mockResolvedValueOnce(mockAsyncResponse);
        mockGetLicense.mockResolvedValueOnce({ isActive: true, hasAtLeast: () => true });
        const esSearch = esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);
        await firstValueFrom(
          esSearch.search(
            { params: { query: 'from logs' } },
            { approximation: true },
            depsWithLicensing
          )
        );
        const [request] = mockAsyncQuery.mock.calls[0];
        expect(request.approximation).toBe(true);
      });

      it('includes approximation: false when license is enterprise and options.approximation is false', async () => {
        mockAsyncQuery.mockResolvedValueOnce(mockAsyncResponse);
        mockGetLicense.mockResolvedValueOnce({ isActive: true, hasAtLeast: () => true });
        const esSearch = esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);
        await firstValueFrom(
          esSearch.search(
            { params: { query: 'from logs' } },
            { approximation: false },
            depsWithLicensing
          )
        );
        const [request] = mockAsyncQuery.mock.calls[0];
        expect(request.approximation).toBe(false);
      });

      it('drops approximation and logs a warning when license is below enterprise', async () => {
        mockAsyncQuery.mockResolvedValueOnce(mockAsyncResponse);
        mockGetLicense.mockResolvedValueOnce({ isActive: true, hasAtLeast: () => false });
        const esSearch = esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);
        await firstValueFrom(
          esSearch.search(
            { params: { query: 'from logs' } },
            { approximation: true },
            depsWithLicensing
          )
        );
        const [request] = mockAsyncQuery.mock.calls[0];
        expect(request).not.toHaveProperty('approximation');
        expect(mockWarn).toHaveBeenCalledWith(expect.stringContaining('approximation'));
      });

      it('does not include approximation when licensing is absent from deps', async () => {
        mockAsyncQuery.mockResolvedValueOnce(mockAsyncResponse);
        const esSearch = esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);
        await firstValueFrom(
          esSearch.search({ params: { query: 'from logs' } }, { approximation: true }, mockDeps)
        );
        const [request] = mockAsyncQuery.mock.calls[0];
        expect(request).not.toHaveProperty('approximation');
      });
    });

    it('throws normalized error if ResponseError is thrown', async () => {
      const errResponse = new errors.ResponseError({
        body: indexNotFoundException,
        statusCode: 404,
        headers: {},
        warnings: [],
        meta: {} as any,
      });

      mockAsyncQuery.mockRejectedValue(errResponse);

      const params = {
        query: 'from logs* | limit 10',
      };
      const esSearch = await esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);

      let err: KbnSearchError | undefined;
      try {
        await esSearch.search({ params }, {}, mockDeps).toPromise();
      } catch (e) {
        err = e;
      }
      expect(mockAsyncQuery).toHaveBeenCalled();
      expect(err).toBeInstanceOf(KbnSearchError);
      expect(err?.statusCode).toBe(404);
      expect(err?.message).toBe(errResponse.message);
      expect(err?.errBody).toEqual(indexNotFoundException);
    });

    it('throws normalized error if Error is thrown', async () => {
      const errResponse = new Error('not good');

      mockAsyncQuery.mockRejectedValue(errResponse);

      const params = {
        query: 'from logs* | limit 10',
      };
      const esSearch = await esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);

      let err: KbnSearchError | undefined;
      try {
        await esSearch.search({ params }, {}, mockDeps).toPromise();
      } catch (e) {
        err = e;
      }
      expect(mockAsyncQuery).toHaveBeenCalled();
      expect(err).toBeInstanceOf(KbnSearchError);
      expect(err?.statusCode).toBe(500);
      expect(err?.message).toBe(errResponse.message);
      expect(err?.errBody).toBe(undefined);
    });
  });

  describe('cancel', () => {
    it('makes a DELETE request to async search with the provided ID', async () => {
      mockAsyncQueryDelete.mockResolvedValueOnce(200);

      const id = 'some_id';
      const esSearch = await esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);

      await esSearch.cancel!(id, {}, mockDeps);

      expect(mockAsyncQueryDelete).toHaveBeenCalled();
      const request = mockAsyncQueryDelete.mock.calls[0][0];
      expect(request.id).toBe(id);
    });

    it('throws normalized error on ResponseError', async () => {
      const errResponse = new errors.ResponseError({
        body: xContentParseException,
        statusCode: 400,
        headers: {},
        warnings: [],
        meta: {} as any,
      });
      mockAsyncQueryDelete.mockRejectedValue(errResponse);

      const id = 'some_id';
      const esSearch = await esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);

      let err: KbnServerError | undefined;
      try {
        await esSearch.cancel!(id, {}, mockDeps);
      } catch (e) {
        err = e;
      }

      expect(mockAsyncQueryDelete).toHaveBeenCalled();
      expect(err).toBeInstanceOf(KbnServerError);
      expect(err?.statusCode).toBe(400);
      expect(err?.message).toBe(errResponse.message);
      expect(err?.errBody).toEqual(xContentParseException);
    });
  });

  describe('extend', () => {
    it('makes a GET request to async search with the provided ID and keepAlive', async () => {
      mockAsyncQueryGet.mockResolvedValueOnce(mockAsyncResponse);

      const id = 'some_other_id';
      const keepAlive = '1d';
      const esSearch = await esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);

      await esSearch.extend!(id, keepAlive, {}, mockDeps);

      expect(mockAsyncQueryGet).toHaveBeenCalled();
      const request = mockAsyncQueryGet.mock.calls[0][0];
      expect(request).toEqual({ id, keep_alive: keepAlive });
    });

    it('throws normalized error on ElasticsearchClientError', async () => {
      const errResponse = new errors.ElasticsearchClientError('something is wrong with EsClient');
      mockAsyncQueryGet.mockRejectedValue(errResponse);

      const id = 'some_other_id';
      const keepAlive = '1d';
      const esSearch = await esqlAsyncSearchStrategyProvider(mockSearchConfig, mockLogger);

      let err: KbnServerError | undefined;
      try {
        await esSearch.extend!(id, keepAlive, {}, mockDeps);
      } catch (e) {
        err = e;
      }

      expect(mockAsyncQueryGet).toHaveBeenCalled();
      expect(err).toBeInstanceOf(KbnServerError);
      expect(err?.statusCode).toBe(500);
      expect(err?.message).toBe(errResponse.message);
      expect(err?.errBody).toBe(undefined);
    });
  });
});

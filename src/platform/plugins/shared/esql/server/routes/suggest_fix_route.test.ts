/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CoreSetup, IRouter, PluginInitializerContext } from '@kbn/core/server';
import { loggerMock } from '@kbn/logging-mocks';
import { registerSuggestFixRoute } from './suggest_fix_route';
import { NO_AI_CONNECTOR_ERROR_CODE, SUGGEST_FIX_ROUTE } from '@kbn/esql-types';
import type { EsqlServerPluginStart } from '../types';

jest.mock('@kbn/agent-builder-genai-utils', () => ({
  generateEsql: jest.fn(),
}));

jest.mock('@kbn/data-plugin/server', () => ({
  getRequestAbortedSignal: jest.fn(() => new AbortController().signal),
}));

jest.mock('./helpers', () => ({
  resolveConnectorId: jest.fn(),
  createScopedModel: jest.fn(),
}));

const { generateEsql } = jest.requireMock('@kbn/agent-builder-genai-utils');
const { resolveConnectorId, createScopedModel } = jest.requireMock('./helpers');

function buildMocks() {
  const handler = jest.fn();
  const router = {
    post: jest.fn((_, h) => {
      handler.mockImplementation(h);
    }),
  };

  const uiSettingsClient = { get: jest.fn() };
  const inference = {};
  const esClient = { asCurrentUser: {} };
  const core = {
    elasticsearch: { client: esClient },
    uiSettings: { client: uiSettingsClient },
  };
  const requestHandlerContext = {
    core: Promise.resolve(core),
  };
  const request = { body: {}, headers: {}, events: { aborted$: {} } };
  const response = {
    ok: jest.fn((r) => ({ status: 200, ...r })),
    badRequest: jest.fn((r) => ({ status: 400, ...r })),
    forbidden: jest.fn((r) => ({ status: 403, ...r })),
    customError: jest.fn((r) => ({ status: r?.statusCode ?? 500, ...r })),
  };

  const getStartServices = jest.fn().mockResolvedValue([{}, { inference }]);
  const logger = loggerMock.create();
  const context = { logger: { get: () => logger } };

  return {
    router: router as unknown as IRouter,
    handler,
    requestHandlerContext,
    request,
    response,
    getStartServices:
      getStartServices as unknown as CoreSetup<EsqlServerPluginStart>['getStartServices'],
    context: context as unknown as PluginInitializerContext,
    logger,
  };
}

describe('registerSuggestFixRoute', () => {
  beforeEach(() => jest.clearAllMocks());

  it('registers a POST handler at the correct path', () => {
    const { router, getStartServices, context } = buildMocks();
    registerSuggestFixRoute(router, getStartServices, context);
    expect(router.post).toHaveBeenCalledWith(
      expect.objectContaining({ path: SUGGEST_FIX_ROUTE }),
      expect.any(Function)
    );
  });

  it('accepts null for errorCode (JSON serialises undefined as null)', async () => {
    const { router, handler, requestHandlerContext, request, response, getStartServices, context } =
      buildMocks();
    registerSuggestFixRoute(router, getStartServices, context);

    resolveConnectorId.mockResolvedValue('connector-1');
    createScopedModel.mockResolvedValue({});
    generateEsql.mockResolvedValue({ query: 'FROM correct_index' });

    request.body = {
      queryString: 'FROM wrong_index',
      errorMessage: 'Unknown index',
      errorCode: null,
    };
    await handler(requestHandlerContext, request, response);

    expect(response.ok).toHaveBeenCalledWith({ body: { content: 'FROM correct_index' } });
  });

  it('returns 400 when no connector is configured', async () => {
    const { router, handler, requestHandlerContext, request, response, getStartServices, context } =
      buildMocks();
    registerSuggestFixRoute(router, getStartServices, context);

    resolveConnectorId.mockResolvedValue(null);

    request.body = { queryString: 'FROM index', errorMessage: 'syntax error' };
    await handler(requestHandlerContext, request, response);

    // The client recognizes a missing connector by this code
    expect(response.badRequest).toHaveBeenCalledWith({
      body: expect.objectContaining({ attributes: { code: NO_AI_CONNECTOR_ERROR_CODE } }),
    });
    expect(generateEsql).not.toHaveBeenCalled();
  });

  it('returns 503 when the inference plugin is unavailable', async () => {
    const { router, handler, requestHandlerContext, request, response, context } = buildMocks();
    const getStartServices = jest.fn().mockResolvedValue([{}, {}]);
    registerSuggestFixRoute(
      router,
      getStartServices as unknown as CoreSetup<EsqlServerPluginStart>['getStartServices'],
      context
    );

    request.body = { queryString: 'FROM index', errorMessage: 'syntax error' };
    await handler(requestHandlerContext, request, response);

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 503,
      body: {
        message: 'Inference plugin is unavailable.',
        attributes: { code: 'inference_unavailable' },
      },
    });
    expect(resolveConnectorId).not.toHaveBeenCalled();
    expect(generateEsql).not.toHaveBeenCalled();
  });

  it('returns 403 when the license check fails', async () => {
    const { router, handler, requestHandlerContext, request, response, getStartServices, context } =
      buildMocks();
    registerSuggestFixRoute(router, getStartServices, context);

    resolveConnectorId.mockResolvedValue('connector-1');
    createScopedModel.mockResolvedValue({});

    const licenseError = Object.assign(new Error('license_expired'), { reason: 'license_expired' });
    generateEsql.mockRejectedValue(licenseError);

    request.body = { queryString: 'FROM index', errorMessage: 'syntax error' };
    await handler(requestHandlerContext, request, response);

    expect(response.forbidden).toHaveBeenCalled();
  });

  it('returns 200 with the corrected query on success', async () => {
    const { router, handler, requestHandlerContext, request, response, getStartServices, context } =
      buildMocks();
    registerSuggestFixRoute(router, getStartServices, context);

    resolveConnectorId.mockResolvedValue('connector-1');
    createScopedModel.mockResolvedValue({});
    generateEsql.mockResolvedValue({
      query: 'FROM kibana_sample_data_flights | SORT avg DESC',
    });

    request.body = {
      queryString: 'FROM kibana_sample_data_flights | SORT avg DESCENGING',
      errorMessage: "Unknown function 'DESCENGING'",
    };
    await handler(requestHandlerContext, request, response);

    expect(generateEsql).toHaveBeenCalledWith(
      expect.objectContaining({
        execute: 'none',
        includeDatasets: true,
        includeViews: true,
        // The failing query's sources and source command are kept for the fix
        currentQuery: 'FROM kibana_sample_data_flights | SORT avg DESCENGING',
        sourceResolution: 'cascade',
        allowSourceCommandChange: false,
        sourceSwitching: false,
      })
    );
    expect(response.ok).toHaveBeenCalledWith({
      body: { content: 'FROM kibana_sample_data_flights | SORT avg DESC' },
    });
  });

  describe('outcome record', () => {
    const setup = () => {
      const mocks = buildMocks();
      registerSuggestFixRoute(mocks.router, mocks.getStartServices, mocks.context);
      resolveConnectorId.mockResolvedValue('connector-1');
      createScopedModel.mockResolvedValue({});
      mocks.request.body = { queryString: 'FROM index | EVAL x =', errorMessage: 'syntax error' };
      const run = () => mocks.handler(mocks.requestHandlerContext, mocks.request, mocks.response);
      return { ...mocks, run };
    };

    it('writes one info record in fix mode and keeps the 200 body', async () => {
      const { run, logger, response } = setup();
      generateEsql.mockResolvedValue({
        query: 'FROM index | EVAL x = 1',
        pipelineDiagnostics: { attempts: 2 },
      });

      await run();

      expect(logger.error).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalledTimes(1);
      expect(logger.info).toHaveBeenCalledWith('ES|QL suggest fix ok', {
        event: { action: 'esql_nl_request', outcome: 'success', duration: expect.any(Number) },
        http: { response: { status_code: 200 } },
        labels: {
          esql_nl_route: 'suggest_fix',
          esql_nl_mode: 'fix',
          esql_nl_code: 'ok',
          esql_nl_stage: 'generation',
          esql_nl_status: 'valid',
          esql_nl_current_query_has_source: true,
          esql_nl_attempts: 2,
        },
      });
      expect(response.ok).toHaveBeenCalledWith({ body: { content: 'FROM index | EVAL x = 1' } });
    });

    it('writes one record for the 400 and adds the code to the body', async () => {
      const { run, logger, response } = setup();
      resolveConnectorId.mockResolvedValue(null);

      await run();

      expect(logger.info).toHaveBeenCalledTimes(1);
      expect(logger.info.mock.calls[0][1]).toMatchObject({
        http: { response: { status_code: 400 } },
        labels: { esql_nl_code: 'no_ai_connector', esql_nl_stage: 'connector' },
      });
      expect(response.badRequest).toHaveBeenCalledWith({
        body: { message: 'No AI connector available.', attributes: { code: 'no_ai_connector' } },
      });
    });

    it('keeps the error line and adds the code and stage to the error body', async () => {
      const { run, logger, response } = setup();
      generateEsql.mockRejectedValue(
        Object.assign(new Error('Could not generate ESQL query: boom'), {
          stage: 'generation',
          cause: new Error('boom'),
        })
      );

      await run();

      expect(logger.info).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(
        'ES|QL suggest fix failed: Could not generate ESQL query: boom',
        expect.objectContaining({
          http: { response: { status_code: 500 } },
          labels: expect.objectContaining({ esql_nl_code: 'internal', esql_nl_mode: 'fix' }),
        })
      );
      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 500,
        body: {
          message: 'Could not generate ESQL query: boom',
          attributes: { code: 'internal', stage: 'generation' },
        },
      });
    });

    it('never writes the query or the error being fixed into the record meta', async () => {
      const { run, logger, request } = setup();
      request.body = {
        queryString: 'FROM canaryidx5a1f | EVAL x =',
        errorMessage: 'canaryerr2b7c',
      };
      generateEsql.mockResolvedValue({ query: 'FROM canaryidx5a1f | EVAL x = 1' });

      await run();

      const serializedMeta = JSON.stringify(logger.info.mock.calls[0][1]);
      expect(serializedMeta).not.toContain('canaryidx5a1f');
      expect(serializedMeta).not.toContain('canaryerr2b7c');
    });
  });

  it.each([
    'aggregate function [RATE(bytes)] can only be used with the TS command',
    'time_series aggregate[rate(bytes)] can only be used in a time-series query',
    'Function BUCKET is not supported in time series (TS) pipelines',
  ])('lets the fix change the source command for "%s"', async (errorMessage) => {
    const { router, handler, requestHandlerContext, request, response, getStartServices, context } =
      buildMocks();
    registerSuggestFixRoute(router, getStartServices, context);

    resolveConnectorId.mockResolvedValue('connector-1');
    createScopedModel.mockResolvedValue({});
    generateEsql.mockResolvedValue({ query: 'TS metrics-* | STATS RATE(bytes)' });

    request.body = { queryString: 'FROM metrics-* | STATS RATE(bytes)', errorMessage };
    await handler(requestHandlerContext, request, response);

    expect(generateEsql).toHaveBeenCalledWith(
      expect.objectContaining({ allowSourceCommandChange: true, sourceSwitching: false })
    );
  });
});

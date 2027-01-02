/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { errors } from '@elastic/elasticsearch';
import type { CoreSetup, IRouter, PluginInitializerContext } from '@kbn/core/server';
import { loggerMock } from '@kbn/logging-mocks';
import { registerNLtoESQLRoute } from './nl_to_esql_route';
import { NL_TO_ESQL_ROUTE, NO_AI_CONNECTOR_ERROR_CODE } from '@kbn/esql-types';
import type { EsqlServerPluginStart } from '../types';

jest.mock('@kbn/agent-builder-genai-utils', () => ({
  generateEsql: jest.fn(),
  generateEsqlCompletion: jest.fn(),
}));

jest.mock('@kbn/data-plugin/server', () => ({
  getRequestAbortedSignal: jest.fn(() => new AbortController().signal),
}));

jest.mock('./helpers', () => ({
  resolveConnectorId: jest.fn(),
  createScopedModel: jest.fn(),
}));

const { generateEsql, generateEsqlCompletion } = jest.requireMock('@kbn/agent-builder-genai-utils');
const { resolveConnectorId, createScopedModel } = jest.requireMock('./helpers');
const { getRequestAbortedSignal } = jest.requireMock('@kbn/data-plugin/server');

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

const createResponseError = (statusCode: number, type: string) =>
  new errors.ResponseError({
    statusCode,
    body: { error: { type, reason: 'details' } },
    warnings: [],
    headers: {},
    meta: {} as never,
  });

/** Shape of the error generateEsql throws: the original error is kept as `cause`. */
const createGenerateEsqlError = (cause: Error, stage: 'selection' | 'generation') =>
  Object.assign(new Error(`Could not generate ESQL query: ${cause.message}`), { stage, cause });

/** The meta of every record the handler wrote, at any level. */
const getRecords = (logger: ReturnType<typeof loggerMock.create>) =>
  [...logger.info.mock.calls, ...logger.warn.mock.calls, ...logger.error.mock.calls].map(
    ([message, meta]) => ({ message, meta })
  );

describe('registerNLtoESQLRoute', () => {
  beforeEach(() => jest.clearAllMocks());

  it('registers a POST handler at the correct path', () => {
    const { router, getStartServices, context } = buildMocks();
    registerNLtoESQLRoute(router, getStartServices, context);
    expect(router.post).toHaveBeenCalledWith(
      expect.objectContaining({ path: NL_TO_ESQL_ROUTE }),
      expect.any(Function)
    );
  });

  it('returns 400 when no connector is configured', async () => {
    const { router, handler, requestHandlerContext, request, response, getStartServices, context } =
      buildMocks();
    registerNLtoESQLRoute(router, getStartServices, context);

    resolveConnectorId.mockResolvedValue(null);

    request.body = { nlInstruction: 'count flights per carrier' };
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
    registerNLtoESQLRoute(
      router,
      getStartServices as unknown as CoreSetup<EsqlServerPluginStart>['getStartServices'],
      context
    );

    request.body = { nlInstruction: 'count flights per carrier' };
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
    registerNLtoESQLRoute(router, getStartServices, context);

    resolveConnectorId.mockResolvedValue('connector-1');
    createScopedModel.mockResolvedValue({});

    const licenseError = Object.assign(new Error('license_expired'), { reason: 'license_expired' });
    generateEsql.mockRejectedValue(licenseError);

    request.body = { nlInstruction: 'count flights per carrier' };
    await handler(requestHandlerContext, request, response);

    expect(response.forbidden).toHaveBeenCalled();
  });

  it('returns 200 with the generated query on success', async () => {
    const { router, handler, requestHandlerContext, request, response, getStartServices, context } =
      buildMocks();
    registerNLtoESQLRoute(router, getStartServices, context);

    resolveConnectorId.mockResolvedValue('connector-1');
    createScopedModel.mockResolvedValue({});
    generateEsql.mockResolvedValue({ query: 'FROM kibana_sample_data_flights' });

    request.body = { nlInstruction: 'show me all flights' };
    await handler(requestHandlerContext, request, response);

    expect(generateEsql).toHaveBeenCalledWith(
      expect.objectContaining({ execute: 'none', includeDatasets: true, includeViews: true })
    );
    expect(response.ok).toHaveBeenCalledWith({
      body: { content: 'FROM kibana_sample_data_flights', status: 'valid' },
    });
  });

  it('passes the trimmed current query and resolves the source from it first', async () => {
    const { router, handler, requestHandlerContext, request, response, getStartServices, context } =
      buildMocks();
    registerNLtoESQLRoute(router, getStartServices, context);

    resolveConnectorId.mockResolvedValue('connector-1');
    createScopedModel.mockResolvedValue({});
    generateEsql.mockResolvedValue({ query: 'FROM web-logs | WHERE log.level == "error"' });

    request.body = { nlInstruction: 'only errors', currentQuery: '  FROM web-logs | LIMIT 10\n' };
    await handler(requestHandlerContext, request, response);

    expect(generateEsql).toHaveBeenCalledWith(
      expect.objectContaining({
        currentQuery: 'FROM web-logs | LIMIT 10',
        sourceResolution: 'cascade',
      })
    );
  });

  it('does not call generateEsql for a completion request (uses generateEsqlCompletion instead)', async () => {
    const { router, handler, requestHandlerContext, request, response, getStartServices, context } =
      buildMocks();
    registerNLtoESQLRoute(router, getStartServices, context);

    resolveConnectorId.mockResolvedValue('connector-1');
    createScopedModel.mockResolvedValue({});
    generateEsqlCompletion.mockResolvedValue({ content: ' | LIMIT 10', replacesNext: false });

    request.body = {
      nlInstruction: 'limit to 10',
      currentQuery: 'FROM speedtest_fixed',
      isCompletion: true,
    };
    await handler(requestHandlerContext, request, response);

    expect(generateEsqlCompletion).toHaveBeenCalled();
    expect(generateEsql).not.toHaveBeenCalled();
    expect(response.ok).toHaveBeenCalledWith({
      body: { content: ' | LIMIT 10', replacesNext: false },
    });
  });

  describe('outcome record', () => {
    const setup = () => {
      const mocks = buildMocks();
      registerNLtoESQLRoute(mocks.router, mocks.getStartServices, mocks.context);
      resolveConnectorId.mockResolvedValue('connector-1');
      createScopedModel.mockResolvedValue({});
      mocks.request.body = { nlInstruction: 'show me all flights' };
      const run = () => mocks.handler(mocks.requestHandlerContext, mocks.request, mocks.response);
      return { ...mocks, run };
    };

    it.each([
      [
        'a valid query',
        { query: 'FROM flights', pipelineDiagnostics: { attempts: 1 } },
        { code: 'ok', status: 'valid', outcome: 'success' },
      ],
      [
        'an invalid query',
        { query: 'FROM flights | x', error: 'bad', pipelineDiagnostics: { attempts: 3 } },
        { code: 'validation_failed', status: 'invalid', outcome: 'failure' },
      ],
      [
        'no query',
        { query: undefined, error: 'refused', pipelineDiagnostics: { attempts: 1 } },
        { code: 'no_query', status: 'no_query', outcome: 'failure' },
      ],
    ])(
      'writes one info record for %s and adds status and pipeline to the body',
      async (_, result, expected) => {
        const { run, logger, response } = setup();
        generateEsql.mockResolvedValue(result);

        await run();

        const records = getRecords(logger);
        expect(records).toHaveLength(1);
        expect(logger.info).toHaveBeenCalledWith(
          `ES|QL natural language to ES|QL ${expected.code}`,
          expect.anything()
        );
        expect(records[0].meta).toMatchObject({
          event: { action: 'esql_nl_request', outcome: expected.outcome },
          http: { response: { status_code: 200 } },
          labels: {
            esql_nl_route: 'nl_to_esql',
            esql_nl_mode: 'full',
            esql_nl_code: expected.code,
            esql_nl_status: expected.status,
            esql_nl_stage: 'generation',
            esql_nl_attempts: result.pipelineDiagnostics.attempts,
          },
        });
        expect(response.ok).toHaveBeenCalledWith({
          body: {
            content: result.query,
            status: expected.status,
            pipeline: { attempts: result.pipelineDiagnostics.attempts },
          },
        });
      }
    );

    it('writes one record for the 400 and adds the code to the body', async () => {
      const { run, logger, response } = setup();
      resolveConnectorId.mockResolvedValue(null);

      await run();

      const records = getRecords(logger);
      expect(records).toHaveLength(1);
      expect(records[0].meta).toMatchObject({
        http: { response: { status_code: 400 } },
        labels: { esql_nl_code: 'no_ai_connector', esql_nl_stage: 'connector' },
      });
      expect(response.badRequest).toHaveBeenCalledWith({
        body: { message: 'No AI connector available.', attributes: { code: 'no_ai_connector' } },
      });
    });

    it('writes one record for the 503', async () => {
      const { router, handler, requestHandlerContext, request, response, context, logger } =
        buildMocks();
      const getStartServices = jest.fn().mockResolvedValue([{}, {}]);
      registerNLtoESQLRoute(
        router,
        getStartServices as unknown as CoreSetup<EsqlServerPluginStart>['getStartServices'],
        context
      );
      request.body = { nlInstruction: 'count flights per carrier' };

      await handler(requestHandlerContext, request, response);

      const records = getRecords(logger);
      expect(records).toHaveLength(1);
      expect(records[0].meta).toMatchObject({
        http: { response: { status_code: 503 } },
        labels: { esql_nl_code: 'inference_unavailable', esql_nl_stage: 'connector' },
      });
    });

    it('keeps the 403 error line and adds the code and stage to the body', async () => {
      const { run, logger, response } = setup();
      generateEsql.mockRejectedValue(
        Object.assign(new Error('license_expired'), { reason: 'license_expired' })
      );

      await run();

      expect(getRecords(logger)).toHaveLength(1);
      expect(logger.error).toHaveBeenCalledWith(
        'ES|QL natural language to ES|QL failed: license_expired',
        expect.objectContaining({
          error: { type: 'Error' },
          http: { response: { status_code: 403 } },
          labels: expect.objectContaining({ esql_nl_code: 'license_required' }),
        })
      );
      expect(response.forbidden).toHaveBeenCalledWith({
        body: {
          message: 'license_expired',
          attributes: { code: 'license_required', stage: 'setup' },
        },
      });
    });

    it('keeps the 500 error line and takes the stage from the thrown error', async () => {
      const { run, logger, response } = setup();
      generateEsql.mockRejectedValue(
        createGenerateEsqlError(createResponseError(403, 'security_exception'), 'generation')
      );

      await run();

      expect(getRecords(logger)).toHaveLength(1);
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringMatching(
          /^ES\|QL natural language to ES\|QL failed: Could not generate ESQL query: /
        ),
        expect.objectContaining({
          event: expect.objectContaining({ outcome: 'failure' }),
          error: { type: 'security_exception' },
          http: { response: { status_code: 500 } },
          labels: expect.objectContaining({
            esql_nl_code: 'es_forbidden',
            esql_nl_stage: 'generation',
          }),
        })
      );
      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 500,
        body: {
          message: expect.stringMatching(/^Could not generate ESQL query: /),
          attributes: { code: 'es_forbidden', stage: 'generation' },
        },
      });
    });

    it('maps a NO_DATA error to the selection stage', async () => {
      const { run, response } = setup();
      generateEsql.mockRejectedValue(
        Object.assign(new Error('Could not discover a suitable index'), { code: 'NO_DATA' })
      );

      await run();

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 500,
        body: {
          message: 'Could not discover a suitable index',
          attributes: { code: 'source_not_determined', stage: 'selection' },
        },
      });
    });

    it('reports the connector stage when the model cannot be created', async () => {
      const { run, response } = setup();
      createScopedModel.mockRejectedValue(new Error('connector not found'));

      await run();

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 500,
        body: {
          message: 'connector not found',
          attributes: { code: 'internal', stage: 'connector' },
        },
      });
    });

    it('records an abort that throws at info level, without the error line', async () => {
      const { run, logger, response } = setup();
      const controller = new AbortController();
      getRequestAbortedSignal.mockReturnValueOnce(controller.signal);
      generateEsql.mockImplementation(async () => {
        controller.abort();
        throw new Error('socket hang up');
      });

      await run();

      expect(logger.error).not.toHaveBeenCalled();
      expect(getRecords(logger)).toEqual([
        {
          message: 'ES|QL natural language to ES|QL aborted',
          meta: expect.objectContaining({
            event: expect.objectContaining({ outcome: 'unknown' }),
            labels: expect.objectContaining({ esql_nl_code: 'aborted' }),
          }),
        },
      ]);
      expect(response.customError).toHaveBeenCalledWith(
        expect.objectContaining({ statusCode: 500 })
      );
    });

    it('records a request the user left as aborted, also when generation finished', async () => {
      const { run, logger, response } = setup();
      const controller = new AbortController();
      getRequestAbortedSignal.mockReturnValueOnce(controller.signal);
      generateEsql.mockImplementation(async () => {
        controller.abort();
        return { query: 'FROM flights | STATS count = COUNT(*) BY carrier' };
      });

      await run();

      expect(getRecords(logger)).toEqual([
        {
          message: 'ES|QL natural language to ES|QL aborted',
          meta: expect.objectContaining({
            labels: expect.objectContaining({ esql_nl_code: 'aborted', esql_nl_status: 'valid' }),
          }),
        },
      ]);
      expect(response.ok).toHaveBeenCalled();
    });

    it('answers 403 for a license error that generateEsql wrapped', async () => {
      const { run, logger, response } = setup();
      generateEsql.mockRejectedValue(
        createGenerateEsqlError(
          Object.assign(new Error('license_expired'), { reason: 'license_expired' }),
          'generation'
        )
      );

      await run();

      expect(logger.error.mock.calls[0][1]).toMatchObject({
        http: { response: { status_code: 403 } },
        labels: { esql_nl_code: 'license_required', esql_nl_stage: 'generation' },
      });
      expect(response.forbidden).toHaveBeenCalledWith({
        body: {
          message: expect.stringMatching(/^Could not generate ESQL query: /),
          attributes: { code: 'license_required', stage: 'generation' },
        },
      });
    });

    it('records the completion mode and stage', async () => {
      const { run, logger, request } = setup();
      generateEsqlCompletion.mockResolvedValue({ content: ' | LIMIT 10', replacesNext: false });
      request.body = {
        nlInstruction: 'limit to 10',
        currentQuery: 'FROM speedtest_fixed',
        isCompletion: true,
      };

      await run();

      expect(getRecords(logger)).toHaveLength(1);
      expect(logger.info.mock.calls[0][1]).toMatchObject({
        labels: { esql_nl_mode: 'completion', esql_nl_stage: 'completion', esql_nl_code: 'ok' },
      });
      expect(logger.info.mock.calls[0][1]?.labels).not.toHaveProperty('esql_nl_status');
    });

    it.each([
      ['FROM flights | LIMIT 10', true],
      ['TS metrics | STATS AVG(cpu)', true],
      ['', false],
      ['ROW a = 1', false],
    ])('reports whether the current query %j has a source', async (currentQuery, expected) => {
      const { run, logger, request } = setup();
      generateEsql.mockResolvedValue({ query: 'FROM flights' });
      request.body = { nlInstruction: 'show me all flights', currentQuery };

      await run();

      expect(logger.info.mock.calls[0][1]?.labels?.esql_nl_current_query_has_source).toBe(expected);
    });

    it('never writes the instruction, the query or index names into the record meta', async () => {
      const { run, logger, request } = setup();
      request.body = {
        nlInstruction: 'count canarynl8f2a events',
        currentQuery: 'FROM canaryidx3c9d | WHERE msg == "canaryq7e1b"',
      };
      generateEsql.mockRejectedValue(
        createGenerateEsqlError(new Error("No resource found for 'canaryidx3c9d'"), 'generation')
      );

      await run();

      const [{ meta }] = getRecords(logger);
      const serializedMeta = JSON.stringify(meta);
      for (const token of ['canarynl8f2a', 'canaryidx3c9d', 'canaryq7e1b']) {
        expect(serializedMeta).not.toContain(token);
      }
      expect(meta).toMatchObject({ labels: { esql_nl_code: 'source_not_found' } });
    });
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { Type } from '@kbn/config-schema';
import type { IRouter, RequestHandler } from '@kbn/core/server';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import {
  MAX_MEMORY_ID_LENGTH,
  MAX_RECALL_QUERY_LENGTH,
  MAX_RECALL_TOKEN_BUDGET,
  MIN_RECALL_TOKEN_BUDGET,
  type RecallJsonResponse,
} from '@kbn/context-engine-common';
import { registerRecallRoutes } from './recall';
import {
  AI_INDEX_API_VERSION,
  MAX_MEMORY_USER_ID_LENGTH,
  MAX_RECALL_INCLUDE_ENTRY_LENGTH,
  MAX_RECALL_INCLUDE_ITEMS,
  MAX_RECALL_SESSION_IDS,
  RECALL_PATH,
} from '../../common/constants';
import { apiPrivileges } from '../../common/features';
import { AiIndexThrottledError } from '../ai_indices/errors';
import type { RecallClient } from '../recall_client/client';
import {
  ContextEngineDisabledError,
  MANAGE_MEMORY_REQUIRED_MESSAGE,
  MEMORY_DISABLED_MESSAGE,
  MemoryDisabledError,
  MemoryForbiddenError,
  READ_REQUIRED_MESSAGE,
} from '../session_memory_client/errors';

interface RegisteredRoute {
  config: {
    path: string;
    access: string;
    security: { authz: { requiredPrivileges: string[]; extendedPrivileges: string[] } };
    options: { tags: string[]; availability: unknown };
  };
  versionConfig: {
    version: string;
    validate: {
      request: { body: Type<Record<string, unknown>> };
      response: Record<number, { body?: () => Type<unknown> }>;
    };
    options?: { oasOperationObject?: unknown };
  };
  handler: RequestHandler;
}

const esResponseError = (statusCode: number) =>
  new errors.ResponseError(
    elasticsearchClientMock.createApiResponse({
      statusCode,
      body: { error: { type: 'es_rejected_execution_exception', reason: 'too many requests' } },
    })
  );

const emptyResponse: RecallJsonResponse = { results: [], took_ms: 12 };

describe('recall routes', () => {
  let route: RegisteredRoute;
  let response: ReturnType<typeof httpServerMock.createResponseFactory>;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  let getRecallClient: jest.Mock<Promise<RecallClient>>;
  let client: jest.Mocked<RecallClient>;

  const validateBody = (body: unknown) => route.versionConfig.validate.request.body.validate(body);

  const callRoute = async (body: Record<string, unknown>) => {
    const request = httpServerMock.createKibanaRequest({ body: validateBody(body) });
    await route.handler({} as Parameters<RequestHandler>[0], request, response);
    return request;
  };

  const recallInput = () => client.recall.mock.calls[0][0];

  const aiIndexBody = {
    query: 'Why is checkout slow?',
    user_id: 'u_jdoe_profile',
    include: ['ai_index:*'],
  };

  beforeEach(() => {
    logger = loggingSystemMock.createLogger();
    response = httpServerMock.createResponseFactory();
    client = { recall: jest.fn() };
    client.recall.mockResolvedValue(emptyResponse);
    getRecallClient = jest.fn(async () => client);

    const router = {
      versioned: {
        post: jest.fn((config: RegisteredRoute['config']) => ({
          addVersion: (
            versionConfig: RegisteredRoute['versionConfig'],
            handler: RequestHandler
          ) => {
            route = { config, versionConfig, handler };
          },
        })),
      },
    } as unknown as IRouter;

    registerRecallRoutes({ router, logger, getRecallClient });
  });

  describe('registration', () => {
    it('registers a public experimental route that needs read and checks manage memory', () => {
      expect(route.config).toMatchObject({
        path: '/api/context_engine/_recall',
        access: 'public',
        security: {
          authz: {
            requiredPrivileges: [apiPrivileges.readContextEngine],
            extendedPrivileges: [apiPrivileges.manageMemory],
          },
        },
        options: {
          tags: ['oas-tag:context engine'],
          availability: { stability: 'experimental', since: '9.7.0' },
        },
      });
      expect(route.config.path).toBe(RECALL_PATH);
      expect(route.versionConfig.version).toBe(AI_INDEX_API_VERSION);
    });

    it('declares JSON, 403, 404 and 429 responses and links its OAS examples', () => {
      expect(Object.keys(route.versionConfig.validate.response)).toEqual([
        '200',
        '403',
        '404',
        '429',
      ]);
      const options = route.versionConfig.options as { oasOperationObject?: () => string };
      expect(options.oasOperationObject?.()).toMatch(/examples\/recall\.yaml$/);
    });

    it('validates AI index results in the 200 response', () => {
      const responseSchema = route.versionConfig.validate.response[200].body?.();
      const body = {
        results: [
          {
            id: 'ki-1',
            source: 'ai_index:ops',
            date: '2026-11-16T09:58:00.000Z',
            content: 'Checkout depends on the payments service',
            attributes: { tags: ['checkout'], score: 2 },
          },
          {
            id: 'ki-2',
            source: 'ai_index:docs',
            content: 'Minimal KI without date or attributes',
          },
        ],
        took_ms: 5,
      };

      expect(responseSchema?.validate(body)).toEqual(body);
      expect(() =>
        responseSchema?.validate({
          results: [{ id: 'ki-1', source: 'ops', content: 'c' }],
          took_ms: 1,
        })
      ).toThrow();
    });

    const sessionMemoryResult = {
      id: 'memory-1',
      session_id: 'session-1',
      source: 'session_memory',
      date: '2026-11-21T10:00:00.000Z',
      content: 'Checkout latency comes from the pool limit',
    };

    it('validates session memory results in the 200 response', () => {
      const responseSchema = route.versionConfig.validate.response[200].body?.();
      const body = {
        results: [
          { id: 'ki-1', source: 'ai_index:ops', content: 'Checkout depends on payments' },
          { ...sessionMemoryResult, attributes: { incident: 'INC-4211' } },
          { ...sessionMemoryResult, id: 'memory-2' },
        ],
        took_ms: 5,
      };

      expect(responseSchema?.validate(body)).toEqual(body);
    });

    it.each([
      ['a missing session_id', { ...sessionMemoryResult, session_id: undefined }],
      ['a missing date', { ...sessionMemoryResult, date: undefined }],
      ['a non-string attribute', { ...sessionMemoryResult, attributes: { count: 3 } }],
      ['a wrong source', { ...sessionMemoryResult, source: 'sessions' }],
    ])('rejects a session memory result with %s', (_name, result) => {
      const responseSchema = route.versionConfig.validate.response[200].body?.();

      expect(() => responseSchema?.validate({ results: [result], took_ms: 1 })).toThrow();
    });

    const sessionEventResult = {
      id: 'event-1',
      session_id: 'session-1',
      source: 'session_events',
      date: '2026-11-21T09:55:00.000Z',
      role: 'user',
      content: 'Why is checkout slow?',
    };

    it('validates session event results alongside AI index and session memory results in the 200 response', () => {
      const responseSchema = route.versionConfig.validate.response[200].body?.();
      const body = {
        results: [
          { id: 'ki-1', source: 'ai_index:ops', content: 'Checkout depends on payments' },
          { ...sessionMemoryResult, attributes: { incident: 'INC-4211' } },
          sessionEventResult,
          {
            ...sessionEventResult,
            id: 'event-2',
            role: 'assistant',
            content: 'The connection pool is saturated.',
          },
        ],
        took_ms: 5,
      };

      expect(responseSchema?.validate(body)).toEqual(body);
    });

    it.each([
      ['a missing session_id', { ...sessionEventResult, session_id: undefined }],
      ['a missing date', { ...sessionEventResult, date: undefined }],
      ['a missing role', { ...sessionEventResult, role: undefined }],
      ['an invalid role', { ...sessionEventResult, role: 'tool' }],
      ['unexpected attributes', { ...sessionEventResult, attributes: { incident: 'INC-4211' } }],
      ['a wrong source', { ...sessionEventResult, source: 'sessions' }],
      ['session_memory source with a role', { ...sessionEventResult, source: 'session_memory' }],
    ])('rejects a session event result with %s', (_name, result) => {
      const responseSchema = route.versionConfig.validate.response[200].body?.();

      expect(() => responseSchema?.validate({ results: [result], took_ms: 1 })).toThrow();
    });
  });

  describe('client', () => {
    it('gets the client for the request and returns what it recalls', async () => {
      const request = await callRoute(aiIndexBody);

      expect(getRecallClient).toHaveBeenCalledWith(request);
      expect(recallInput()).toEqual({
        query: 'Why is checkout slow?',
        userId: 'u_jdoe_profile',
        include: ['ai_index:*'],
      });
      expect(response.ok).toHaveBeenCalledWith({ body: emptyResponse });
    });

    it('passes the session ids and token budget, and returns results with optional fields', async () => {
      const jsonResponse: RecallJsonResponse = {
        results: [
          {
            id: 'ki-1',
            source: 'ai_index:ops-memory',
            date: '2026-11-16T09:58:00.000Z',
            content: 'Checkout depends on payments',
            attributes: { service: 'checkout' },
          },
          { id: 'ki-2', source: 'ai_index:ops-memory', content: 'No date or attributes' },
        ],
        took_ms: 30,
      };
      client.recall.mockResolvedValueOnce(jsonResponse);

      await callRoute({
        ...aiIndexBody,
        include: ['session_events', 'ai_index:ops-memory'],
        session_ids: ['s1', 's2'],
        token_budget: 2000,
        format: 'json',
      });

      expect(recallInput()).toEqual({
        query: 'Why is checkout slow?',
        userId: 'u_jdoe_profile',
        include: ['session_events', 'ai_index:ops-memory'],
        sessionIds: ['s1', 's2'],
        tokenBudget: 2000,
      });
      expect(response.ok).toHaveBeenCalledWith({ body: jsonResponse });
    });
  });

  describe('errors from the client', () => {
    it('returns 404 Not Found when Context Engine is turned off', async () => {
      client.recall.mockRejectedValueOnce(new ContextEngineDisabledError());

      await callRoute(aiIndexBody);

      expect(response.notFound).toHaveBeenCalledWith({ body: { message: 'Not Found' } });
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('returns 404 with the reason when memory is turned off', async () => {
      client.recall.mockRejectedValueOnce(new MemoryDisabledError());

      await callRoute({ ...aiIndexBody, include: ['session_events'] });

      expect(response.notFound).toHaveBeenCalledWith({
        body: { message: MEMORY_DISABLED_MESSAGE },
      });
      expect(logger.error).not.toHaveBeenCalled();
    });

    it.each([[MANAGE_MEMORY_REQUIRED_MESSAGE], [READ_REQUIRED_MESSAGE]])(
      'returns 403 with the reason: %s',
      async (message) => {
        client.recall.mockRejectedValueOnce(new MemoryForbiddenError(message));

        await callRoute({ ...aiIndexBody, user_id: 'u_other' });

        expect(response.forbidden).toHaveBeenCalledWith({ body: { message } });
        expect(logger.error).not.toHaveBeenCalled();
      }
    );

    it('returns 429 for an Elasticsearch 429 without logging an error', async () => {
      client.recall.mockRejectedValueOnce(esResponseError(429));

      await callRoute(aiIndexBody);

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 429,
        body: { message: 'es_rejected_execution_exception: too many requests' },
      });
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('returns 429 when the session memory search hits an Elasticsearch 429', async () => {
      client.recall.mockRejectedValueOnce(esResponseError(429));

      await callRoute({ ...aiIndexBody, include: ['session_memory'] });

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 429,
        body: { message: 'es_rejected_execution_exception: too many requests' },
      });
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('returns 429 for a throttled readability probe without logging an error', async () => {
      client.recall.mockRejectedValueOnce(new AiIndexThrottledError('too many requests'));

      await callRoute(aiIndexBody);

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 429,
        body: { message: 'too many requests' },
      });
      expect(logger.error).not.toHaveBeenCalled();
    });

    it.each([
      ['an Elasticsearch 400', esResponseError(400)],
      ['an Elasticsearch 503', esResponseError(503)],
      ['a generic error', new Error('cluster unavailable')],
    ])('logs and rethrows %s without forwarding its status', async (_name, error) => {
      client.recall.mockRejectedValueOnce(error);

      await expect(callRoute(aiIndexBody)).rejects.toThrow(error);
      expect(logger.error).toHaveBeenCalledWith(error.stack);
      expect(response.customError).not.toHaveBeenCalled();
    });

    it('logs and rethrows when the client cannot be created', async () => {
      const error = new Error('plugin has not started');
      getRecallClient.mockRejectedValueOnce(error);

      await expect(callRoute(aiIndexBody)).rejects.toThrow(error);
      expect(logger.error).toHaveBeenCalledWith(error.stack);
      expect(client.recall).not.toHaveBeenCalled();
    });
  });

  describe('validation', () => {
    const valid = { query: 'q', user_id: 'u1', include: ['session_events'] };
    const tooLong = (length: number) => 'x'.repeat(length + 1);

    it('accepts a minimal request', () => {
      expect(() => validateBody(valid)).not.toThrow();
    });

    it.each([MIN_RECALL_TOKEN_BUDGET, MAX_RECALL_TOKEN_BUDGET])(
      'accepts a full request with token_budget %d',
      (tokenBudget) => {
        expect(() =>
          validateBody({
            ...valid,
            include: ['session_events', 'session_memory', 'ai_index:*', 'ai_index:ops-memory'],
            session_ids: ['s1'],
            token_budget: tokenBudget,
            format: 'json',
          })
        ).not.toThrow();
      }
    );

    it.each([
      ['a missing query', { user_id: 'u1', include: ['session_events'] }],
      ['a blank query', { ...valid, query: '   ' }],
      ['an over-long query', { ...valid, query: tooLong(MAX_RECALL_QUERY_LENGTH) }],
      ['a missing user_id', { query: 'q', include: ['session_events'] }],
      ['a blank user_id', { ...valid, user_id: ' ' }],
      ['an over-long user_id', { ...valid, user_id: tooLong(MAX_MEMORY_USER_ID_LENGTH) }],
      ['a missing include', { query: 'q', user_id: 'u1' }],
      ['an empty include', { ...valid, include: [] }],
      ['an unknown include store', { ...valid, include: ['sessions'] }],
      ['an include with an empty AI index id', { ...valid, include: ['ai_index:'] }],
      ['an include with an invalid AI index id', { ...valid, include: ['ai_index:UPPER'] }],
      [
        'an over-long include entry',
        { ...valid, include: [`ai_index:${tooLong(MAX_RECALL_INCLUDE_ENTRY_LENGTH)}`] },
      ],
      [
        'too many include entries',
        { ...valid, include: Array(MAX_RECALL_INCLUDE_ITEMS + 1).fill('session_events') },
      ],
      ['a blank session_ids entry', { ...valid, session_ids: [' '] }],
      [
        'an over-long session_ids entry',
        { ...valid, session_ids: [tooLong(MAX_MEMORY_ID_LENGTH)] },
      ],
      [
        'too many session_ids',
        { ...valid, session_ids: Array(MAX_RECALL_SESSION_IDS + 1).fill('s1') },
      ],
      ['a token_budget below the minimum', { ...valid, token_budget: MIN_RECALL_TOKEN_BUDGET - 1 }],
      ['a token_budget above the maximum', { ...valid, token_budget: MAX_RECALL_TOKEN_BUDGET + 1 }],
      ['a fractional token_budget', { ...valid, token_budget: 1500.5 }],
      ['the yaml format, which is not supported yet', { ...valid, format: 'yaml' }],
      ['an unknown format', { ...valid, format: 'xml' }],
      ['an unknown top-level field', { ...valid, limit: 10 }],
    ])('rejects %s', (_name, body) => {
      expect(() => validateBody(body)).toThrow();
    });
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { IRouter, RequestHandler } from '@kbn/core/server';
import { httpServerMock } from '@kbn/core/server/mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { AI_INDEX_API_VERSION, SESSION_MEMORY_LIST_PATH } from '../../common/constants';
import { apiPrivileges } from '../../common/features';
import type { SessionMemoryClient } from '../session_memory_client/client';
import {
  ContextEngineDisabledError,
  MemoryDisabledError,
  MemoryForbiddenError,
} from '../session_memory_client/errors';
import { registerSessionMemoryListRoute } from './session_memory_list';

interface QuerySchema {
  validate: (query: unknown) => unknown;
}

const esResponseError = (statusCode: number) =>
  new errors.ResponseError(
    elasticsearchClientMock.createApiResponse({
      statusCode,
      body: { error: { type: 'es_rejected_execution_exception', reason: 'too many requests' } },
    })
  );

describe('session memory list route', () => {
  let client: jest.Mocked<Pick<SessionMemoryClient, 'listMemories'>>;
  let config: { path: string; access: string; security: unknown };
  let version: {
    version: string;
    validate: { request: { query: QuerySchema }; response: Record<string, unknown> };
  };
  let handler: RequestHandler;

  const call = async (query: Record<string, unknown>) => {
    const response = httpServerMock.createResponseFactory();
    await handler(
      {} as Parameters<RequestHandler>[0],
      httpServerMock.createKibanaRequest({ query }),
      response
    );
    return response;
  };

  beforeEach(() => {
    client = { listMemories: jest.fn().mockResolvedValue([]) };
    const get = (routeConfig: typeof config) => ({
      addVersion: (routeVersion: typeof version, routeHandler: RequestHandler) => {
        config = routeConfig;
        version = routeVersion;
        handler = routeHandler;
      },
    });
    registerSessionMemoryListRoute({
      router: { versioned: { get } } as unknown as IRouter,
      getSessionMemoryClient: async () => client as unknown as SessionMemoryClient,
    });
  });

  it('registers one public route that needs the read privilege', () => {
    expect(config).toMatchObject({
      path: SESSION_MEMORY_LIST_PATH,
      access: 'public',
      security: {
        authz: {
          requiredPrivileges: [apiPrivileges.readContextEngine],
          extendedPrivileges: [apiPrivileges.manageMemory],
        },
      },
    });
    expect(version.version).toBe(AI_INDEX_API_VERSION);
  });

  it('declares 200, 403, 404 and 429 responses', () => {
    expect(Object.keys(version.validate.response)).toEqual(['200', '403', '404', '429']);
  });

  it('takes only an optional session and user', () => {
    const { query } = version.validate.request;

    expect(query.validate({})).toEqual({});
    expect(query.validate({ session_id: 's-1', user_id: 'u_other' })).toEqual({
      session_id: 's-1',
      user_id: 'u_other',
    });
    expect(() => query.validate({ session_id: ' ' })).toThrow();
    expect(() => query.validate({ user_id: '' })).toThrow();
    expect(() => query.validate({ limit: 10 })).toThrow();
    expect(() => query.validate({ ai_index_ids: ['ops'] })).toThrow();
  });

  it('lists the memories of a session in full', async () => {
    client.listMemories.mockResolvedValueOnce([
      {
        id: 'm-1',
        sessionId: 's-1',
        userId: 'jdoe',
        aiIndexIds: ['ops'],
        content: 'The pool limit causes the latency.',
        attributes: { path: '/scratch/ops/pool.md' },
        revisedAt: '2026-11-09T09:00:00.000Z',
      },
      {
        id: 'm-2',
        sessionId: 's-1',
        userId: 'jdoe',
        aiIndexIds: [],
        content: 'Ask who owns the pool settings.',
        attributes: {},
        revisedAt: '2026-11-09T08:00:00.000Z',
      },
    ]);

    const response = await call({ session_id: 's-1' });

    expect(client.listMemories).toHaveBeenCalledWith({ userId: undefined, sessionId: 's-1' });
    // A memory without attributes is returned without the field, and never with its user.
    expect(response.ok).toHaveBeenCalledWith({
      body: {
        memories: [
          {
            id: 'm-1',
            session_id: 's-1',
            ai_index_ids: ['ops'],
            date: '2026-11-09T09:00:00.000Z',
            content: 'The pool limit causes the latency.',
            attributes: { path: '/scratch/ops/pool.md' },
          },
          {
            id: 'm-2',
            session_id: 's-1',
            ai_index_ids: [],
            date: '2026-11-09T08:00:00.000Z',
            content: 'Ask who owns the pool settings.',
          },
        ],
      },
    });
  });

  it('lists for the user named in the query', async () => {
    await call({ user_id: 'u_other' });

    expect(client.listMemories).toHaveBeenCalledWith({ userId: 'u_other', sessionId: undefined });
  });

  it('answers 403 and 404 the way the write routes do', async () => {
    client.listMemories
      .mockRejectedValueOnce(new MemoryForbiddenError('no'))
      .mockRejectedValueOnce(new MemoryDisabledError())
      .mockRejectedValueOnce(new ContextEngineDisabledError());

    const forbidden = await call({});
    const memoryOff = await call({});
    const contextEngineOff = await call({});

    expect(forbidden.forbidden).toHaveBeenCalledWith({ body: { message: 'no' } });
    expect(memoryOff.notFound).toHaveBeenCalledWith({
      body: { message: new MemoryDisabledError().message },
    });
    expect(contextEngineOff.notFound).toHaveBeenCalledWith({ body: { message: 'Not Found' } });
  });

  it('answers 429 when Elasticsearch rejects the search as overloaded', async () => {
    client.listMemories.mockRejectedValueOnce(esResponseError(429));

    const overloaded = await call({});

    expect(overloaded.customError).toHaveBeenCalledWith({
      statusCode: 429,
      body: { message: 'es_rejected_execution_exception: too many requests' },
    });
  });

  it('rethrows an error it does not know', async () => {
    client.listMemories.mockRejectedValueOnce(new Error('boom'));

    await expect(call({})).rejects.toThrow('boom');
  });

  it('rethrows an Elasticsearch error that is not a 429', async () => {
    const unavailable = esResponseError(503);
    client.listMemories.mockRejectedValueOnce(unavailable);

    await expect(call({})).rejects.toBe(unavailable);
  });
});

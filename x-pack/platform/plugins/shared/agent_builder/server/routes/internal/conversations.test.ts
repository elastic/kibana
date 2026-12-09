/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IRouter } from '@kbn/core/server';
import { kibanaResponseFactory } from '@kbn/core/server';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import {
  createBadRequestError,
  createConversationAlreadyExistsError,
  createForbiddenError,
} from '@kbn/agent-builder-common';
import { registerInternalConversationRoutes } from './conversations';
import type { RouteDependencies } from '../types';
import { internalApiPath } from '../../../common/constants';

const MARK_READ_PATH = `${internalApiPath}/conversations/{conversation_id}/_mark_read`;
const SET_PINNED_PATH = `${internalApiPath}/conversations/{conversation_id}/_set_pinned`;
const SEARCH_PATH = `${internalApiPath}/conversations/_search`;

describe('registerInternalConversationRoutes - _mark_read', () => {
  let routeHandler: (ctx: any, req: any, res: any) => Promise<any>;
  let markRead: jest.Mock;

  const createMockContext = () => ({
    core: Promise.resolve({}),
    licensing: Promise.resolve({
      license: { status: 'active', hasAtLeast: jest.fn().mockReturnValue(true) },
    }),
  });

  const createRequest = (overrides: { params?: object; body?: object } = {}) =>
    httpServerMock.createKibanaRequest({
      method: 'post',
      path: MARK_READ_PATH,
      params: { conversation_id: 'conv-1' },
      body: { read: true },
      ...overrides,
    });

  beforeEach(() => {
    jest.clearAllMocks();

    markRead = jest.fn().mockResolvedValue({ id: 'conv-1', read: true });

    const getInternalServices = jest.fn().mockReturnValue({
      conversations: {
        getScopedClient: jest.fn().mockResolvedValue({ markRead }),
      },
    });

    const routeHandlers: Record<string, (ctx: any, req: any, res: any) => Promise<any>> = {};

    const router = {
      post: jest
        .fn()
        .mockImplementation(
          (config: { path: string }, handler: (ctx: any, req: any, res: any) => Promise<any>) => {
            routeHandlers[config.path] = handler;
          }
        ),
      patch: jest.fn(),
      get: jest.fn(),
    } as unknown as IRouter;

    registerInternalConversationRoutes({
      router,
      getInternalServices,
      logger: loggingSystemMock.createLogger(),
    } as unknown as RouteDependencies);

    routeHandler = routeHandlers[MARK_READ_PATH];
  });

  it('updates read state using conversation accessor permissions', async () => {
    const response = await routeHandler(
      createMockContext() as any,
      createRequest(),
      kibanaResponseFactory
    );

    expect(markRead).toHaveBeenCalledWith('conv-1', true);
    expect(response.status).toBe(200);
    expect(response.payload).toMatchObject({ id: 'conv-1', read: true });
  });
});

const APPLY_TEMPLATE_PATH = `${internalApiPath}/conversations/{conversation_id}/_apply_template`;

describe('registerInternalConversationRoutes - _apply_template', () => {
  let routeHandler: (ctx: any, req: any, res: any) => Promise<any>;
  let applyTemplate: jest.Mock;

  const createMockContext = ({ featureFlagEnabled = true } = {}) => ({
    core: Promise.resolve({
      uiSettings: { client: { get: jest.fn().mockResolvedValue(featureFlagEnabled) } },
    }),
    licensing: Promise.resolve({
      license: { status: 'active', hasAtLeast: jest.fn().mockReturnValue(true) },
    }),
  });

  const createRequest = (overrides: { params?: object; body?: object } = {}) =>
    httpServerMock.createKibanaRequest({
      method: 'post',
      path: APPLY_TEMPLATE_PATH,
      params: { conversation_id: 'conv-1' },
      body: { template_id: 'phishing' },
      ...overrides,
    });

  beforeEach(() => {
    jest.clearAllMocks();

    applyTemplate = jest
      .fn()
      .mockResolvedValue({ id: 'conv-1', template_id: 'phishing', template_version: 1 });

    const getInternalServices = jest.fn().mockReturnValue({
      conversations: {
        getScopedClient: jest.fn().mockResolvedValue({ applyTemplate }),
      },
    });

    const routeHandlers: Record<string, (ctx: any, req: any, res: any) => Promise<any>> = {};

    const router = {
      post: jest
        .fn()
        .mockImplementation(
          (config: { path: string }, handler: (ctx: any, req: any, res: any) => Promise<any>) => {
            routeHandlers[config.path] = handler;
          }
        ),
      patch: jest.fn(),
      get: jest.fn(),
    } as unknown as IRouter;

    registerInternalConversationRoutes({
      router,
      getInternalServices,
      logger: loggingSystemMock.createLogger(),
    } as unknown as RouteDependencies);

    routeHandler = routeHandlers[APPLY_TEMPLATE_PATH];
  });

  it('calls applyTemplate with the conversation id and template id from the request', async () => {
    const response = await routeHandler(
      createMockContext() as any,
      createRequest(),
      kibanaResponseFactory
    );

    expect(applyTemplate).toHaveBeenCalledWith('conv-1', 'phishing', { source: 'http_api' });
    expect(response.status).toBe(200);
    expect(response.payload).toMatchObject({ id: 'conv-1' });
  });

  it('returns 500 when applyTemplate throws an unexpected error', async () => {
    applyTemplate.mockRejectedValue(new Error('something went wrong'));

    const response = await routeHandler(
      createMockContext() as any,
      createRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(500);
  });

  it('applies the template when the experimental features flag is disabled', async () => {
    const response = await routeHandler(
      createMockContext({ featureFlagEnabled: false }) as any,
      createRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(200);
    expect(applyTemplate).toHaveBeenCalledWith('conv-1', 'phishing', { source: 'http_api' });
  });
});

const PATCH_METADATA_PATH = `${internalApiPath}/conversations/{conversation_id}/metadata`;

describe('registerInternalConversationRoutes - PATCH /metadata', () => {
  let routeHandler: (ctx: any, req: any, res: any) => Promise<any>;
  let patchMetadata: jest.Mock;

  const createMockContext = ({ featureFlagEnabled = true } = {}) => ({
    core: Promise.resolve({
      uiSettings: { client: { get: jest.fn().mockResolvedValue(featureFlagEnabled) } },
    }),
    licensing: Promise.resolve({
      license: { status: 'active', hasAtLeast: jest.fn().mockReturnValue(true) },
    }),
  });

  const createRequest = (overrides: { params?: object; body?: object } = {}) =>
    httpServerMock.createKibanaRequest({
      method: 'patch',
      path: PATCH_METADATA_PATH,
      params: { conversation_id: 'conv-1' },
      body: { metadata: { severity: 'high' } },
      ...overrides,
    });

  beforeEach(() => {
    jest.clearAllMocks();

    patchMetadata = jest.fn().mockResolvedValue({
      conversation: { id: 'conv-1', metadata: { severity: 'high' } },
      changedFields: [],
    });

    const getInternalServices = jest.fn().mockReturnValue({
      conversations: {
        getScopedClient: jest.fn().mockResolvedValue({ patchMetadata }),
      },
    });

    const routeHandlers: Record<string, (ctx: any, req: any, res: any) => Promise<any>> = {};

    const router = {
      post: jest.fn(),
      patch: jest
        .fn()
        .mockImplementation(
          (config: { path: string }, handler: (ctx: any, req: any, res: any) => Promise<any>) => {
            routeHandlers[config.path] = handler;
          }
        ),
      get: jest.fn(),
    } as unknown as IRouter;

    registerInternalConversationRoutes({
      router,
      getInternalServices,
      logger: loggingSystemMock.createLogger(),
    } as unknown as RouteDependencies);

    routeHandler = routeHandlers[PATCH_METADATA_PATH];
  });

  it('calls patchMetadata with the conversation id and metadata from the request', async () => {
    const response = await routeHandler(
      createMockContext() as any,
      createRequest(),
      kibanaResponseFactory
    );

    expect(patchMetadata).toHaveBeenCalledWith(
      'conv-1',
      { severity: 'high' },
      { source: 'http_api' }
    );
    expect(response.status).toBe(200);
    expect(response.payload).toMatchObject({ id: 'conv-1', metadata: { severity: 'high' } });
  });

  it('returns 400 when patchMetadata throws a bad-request error', async () => {
    patchMetadata.mockRejectedValue(createBadRequestError('invalid field'));

    const response = await routeHandler(
      createMockContext() as any,
      createRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(400);
  });

  it('returns 500 when patchMetadata throws an unexpected error', async () => {
    patchMetadata.mockRejectedValue(new Error('unexpected'));

    const response = await routeHandler(
      createMockContext() as any,
      createRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(500);
  });

  it('patches the metadata when the experimental features flag is disabled', async () => {
    const response = await routeHandler(
      createMockContext({ featureFlagEnabled: false }) as any,
      createRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(200);
    expect(patchMetadata).toHaveBeenCalled();
  });
});

describe('registerInternalConversationRoutes - _set_pinned', () => {
  let routeHandler: (ctx: any, req: any, res: any) => Promise<any>;
  let setPinned: jest.Mock;

  const createMockContext = () => ({
    core: Promise.resolve({}),
    licensing: Promise.resolve({
      license: { status: 'active', hasAtLeast: jest.fn().mockReturnValue(true) },
    }),
  });

  const createRequest = (overrides: { params?: object; body?: object } = {}) =>
    httpServerMock.createKibanaRequest({
      method: 'post',
      path: SET_PINNED_PATH,
      params: { conversation_id: 'conv-1' },
      body: { pinned: true },
      ...overrides,
    });

  beforeEach(() => {
    jest.clearAllMocks();

    setPinned = jest.fn().mockResolvedValue({ id: 'conv-1', pinned: true });

    const getInternalServices = jest.fn().mockReturnValue({
      conversations: {
        getScopedClient: jest.fn().mockResolvedValue({ setPinned }),
      },
    });

    const routeHandlers: Record<string, (ctx: any, req: any, res: any) => Promise<any>> = {};

    const router = {
      post: jest
        .fn()
        .mockImplementation(
          (config: { path: string }, handler: (ctx: any, req: any, res: any) => Promise<any>) => {
            routeHandlers[config.path] = handler;
          }
        ),
      patch: jest.fn(),
      get: jest.fn(),
    } as unknown as IRouter;

    registerInternalConversationRoutes({
      router,
      getInternalServices,
      logger: loggingSystemMock.createLogger(),
    } as unknown as RouteDependencies);

    routeHandler = routeHandlers[SET_PINNED_PATH];
  });

  it('updates pinned state for the calling user only', async () => {
    const response = await routeHandler(
      createMockContext() as any,
      createRequest(),
      kibanaResponseFactory
    );

    expect(setPinned).toHaveBeenCalledWith('conv-1', true);
    expect(response.status).toBe(200);
    expect(response.payload).toMatchObject({ id: 'conv-1', pinned: true });
  });
});

describe('registerInternalConversationRoutes - _search', () => {
  let routeHandler: (ctx: any, req: any, res: any) => Promise<any>;
  let search: jest.Mock;

  const createMockContext = () => ({
    core: Promise.resolve({}),
    licensing: Promise.resolve({
      license: { status: 'active', hasAtLeast: jest.fn().mockReturnValue(true) },
    }),
  });

  // httpServerMock.createKibanaRequest does not run route validation, so page/per_page
  // defaults are not applied here - pass them explicitly.
  const createRequest = (overrides: { query?: object } = {}) =>
    httpServerMock.createKibanaRequest({
      method: 'get',
      path: SEARCH_PATH,
      query: { query: 'sales', page: 1, per_page: 50 },
      ...overrides,
    });

  beforeEach(() => {
    jest.clearAllMocks();

    search = jest.fn().mockResolvedValue({
      results: [{ id: 'conv-1', title: 'Sales report' }],
      total: 1,
    });

    const getInternalServices = jest.fn().mockReturnValue({
      conversations: {
        getScopedClient: jest.fn().mockResolvedValue({ search }),
      },
    });

    const routeHandlers: Record<string, (ctx: any, req: any, res: any) => Promise<any>> = {};

    const router = {
      post: jest.fn(),
      patch: jest.fn(),
      get: jest
        .fn()
        .mockImplementation(
          (config: { path: string }, handler: (ctx: any, req: any, res: any) => Promise<any>) => {
            routeHandlers[config.path] = handler;
          }
        ),
    } as unknown as IRouter;

    registerInternalConversationRoutes({
      router,
      getInternalServices,
      logger: loggingSystemMock.createLogger(),
    } as unknown as RouteDependencies);

    routeHandler = routeHandlers[SEARCH_PATH];
  });

  it('calls search with the query, agent_id, page, and per_page from the request', async () => {
    await routeHandler(
      createMockContext() as any,
      createRequest({ query: { query: 'sales', agent_id: 'agent-1', page: 2, per_page: 10 } }),
      kibanaResponseFactory
    );

    expect(search).toHaveBeenCalledWith({
      query: 'sales',
      agentId: 'agent-1',
      page: 2,
      perPage: 10,
    });
  });

  it('forwards a filter without a title query', async () => {
    await routeHandler(
      createMockContext() as any,
      createRequest({
        query: { filter: 'template_id: "investigation"', page: 1, per_page: 25 },
      }),
      kibanaResponseFactory
    );

    expect(search).toHaveBeenCalledWith({
      filter: 'template_id: "investigation"',
      agentId: undefined,
      page: 1,
      perPage: 25,
    });
  });

  it('returns the pagination envelope and results', async () => {
    const response = await routeHandler(
      createMockContext() as any,
      createRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(200);
    expect(response.payload).toEqual({
      pagination: { total: 1, page: 1, per_page: 50 },
      results: [{ id: 'conv-1', title: 'Sales report' }],
    });
  });
});

const STEER_PATH = `${internalApiPath}/conversations/{conversation_id}/_steer`;

describe('registerInternalConversationRoutes - _steer', () => {
  let routeHandler: (ctx: any, req: any, res: any) => Promise<any>;
  let appendSteer: jest.Mock;
  let assertCanRunAgent: jest.Mock;

  const createMockContext = () => ({
    core: Promise.resolve({}),
    licensing: Promise.resolve({
      license: { status: 'active', hasAtLeast: jest.fn().mockReturnValue(true) },
    }),
  });

  const createRequest = () =>
    httpServerMock.createKibanaRequest({
      method: 'post',
      path: STEER_PATH,
      params: { conversation_id: 'conv-1' },
      body: { message: 'use a table', event_id: 'evt-1' },
    });

  beforeEach(() => {
    jest.clearAllMocks();

    appendSteer = jest.fn().mockResolvedValue({
      event: { id: 'evt-1', type: 'user_message' },
      alreadyStored: false,
    });
    assertCanRunAgent = jest.fn().mockResolvedValue(undefined);

    const getInternalServices = jest.fn().mockReturnValue({
      conversations: {
        getScopedClient: jest.fn().mockResolvedValue({
          get: jest.fn().mockResolvedValue({ id: 'conv-1', agent_id: 'agent-1' }),
          getUser: () => ({ id: 'u1', username: 'u1' }),
          appendSteer,
        }),
      },
      execution: { assertCanRunAgent },
    });

    const routeHandlers: Record<string, (ctx: any, req: any, res: any) => Promise<any>> = {};

    const router = {
      post: jest
        .fn()
        .mockImplementation(
          (config: { path: string }, handler: (ctx: any, req: any, res: any) => Promise<any>) => {
            routeHandlers[config.path] = handler;
          }
        ),
      patch: jest.fn(),
      get: jest.fn(),
    } as unknown as IRouter;

    registerInternalConversationRoutes({
      router,
      getInternalServices,
      logger: loggingSystemMock.createLogger(),
    } as unknown as RouteDependencies);

    routeHandler = routeHandlers[STEER_PATH];
  });

  it("checks the caller could run the conversation's agent, then stores the steer", async () => {
    const request = createRequest();

    const response = await routeHandler(createMockContext() as any, request, kibanaResponseFactory);

    expect(assertCanRunAgent).toHaveBeenCalledWith({ request, agentId: 'agent-1' });
    expect(appendSteer).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'conv-1', message: 'use a table', eventId: 'evt-1' }),
      { source: 'http_api' }
    );
    expect(response.status).toBe(200);
    expect(response.payload).toEqual({ event: { id: 'evt-1', type: 'user_message' } });
  });

  it('stores nothing when the caller could not run the agent', async () => {
    assertCanRunAgent.mockRejectedValue(createForbiddenError('no'));

    const response = await routeHandler(
      createMockContext() as any,
      createRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(403);
    expect(appendSteer).not.toHaveBeenCalled();
  });
});

const THREAD_PATH = `${internalApiPath}/conversations/{parent_conversation_id}/threads`;
const THREAD_ID = '6f1f9a52-3c1e-4a3e-9d8f-1a2b3c4d5e6f';

describe('registerInternalConversationRoutes - threads', () => {
  let routeHandler: (ctx: any, req: any, res: any) => Promise<any>;
  let listHandler: (ctx: any, req: any, res: any) => Promise<any>;
  let createThread: jest.Mock;
  let listThreads: jest.Mock;
  let executeAgent: jest.Mock;

  const thread = { id: THREAD_ID, agent_id: 'agent-1', events: [] };
  const threads = { results: [{ id: THREAD_ID, title: 'Side question', message_count: 2 }] };

  const createMockContext = ({ featureFlagEnabled = true } = {}) => ({
    core: Promise.resolve({
      uiSettings: { client: { get: jest.fn().mockResolvedValue(featureFlagEnabled) } },
    }),
    licensing: Promise.resolve({
      license: { status: 'active', hasAtLeast: jest.fn().mockReturnValue(true) },
    }),
  });

  const createRequest = (body: object = {}) =>
    httpServerMock.createKibanaRequest({
      method: 'post',
      path: THREAD_PATH,
      params: { parent_conversation_id: 'parent-1' },
      body: { conversation_id: THREAD_ID, ...body },
    });

  beforeEach(() => {
    jest.clearAllMocks();

    createThread = jest.fn().mockResolvedValue(thread);
    listThreads = jest.fn().mockResolvedValue(threads);
    executeAgent = jest.fn().mockResolvedValue({ executionId: 'exec-1' });

    const getInternalServices = jest.fn().mockReturnValue({
      conversations: {
        getScopedClient: jest.fn().mockResolvedValue({ createThread, listThreads }),
      },
      execution: { executeAgent },
    });

    const routeHandlers: Record<string, (ctx: any, req: any, res: any) => Promise<any>> = {};
    const getHandlers: Record<string, (ctx: any, req: any, res: any) => Promise<any>> = {};

    const router = {
      post: jest
        .fn()
        .mockImplementation(
          (config: { path: string }, handler: (ctx: any, req: any, res: any) => Promise<any>) => {
            routeHandlers[config.path] = handler;
          }
        ),
      patch: jest.fn(),
      get: jest
        .fn()
        .mockImplementation(
          (config: { path: string }, handler: (ctx: any, req: any, res: any) => Promise<any>) => {
            getHandlers[config.path] = handler;
          }
        ),
    } as unknown as IRouter;

    registerInternalConversationRoutes({
      router,
      getInternalServices,
      logger: loggingSystemMock.createLogger(),
    } as unknown as RouteDependencies);

    routeHandler = routeHandlers[THREAD_PATH];
    listHandler = getHandlers[THREAD_PATH];
  });

  const createListRequest = () =>
    httpServerMock.createKibanaRequest({
      method: 'get',
      path: THREAD_PATH,
      params: { parent_conversation_id: 'parent-1' },
    });

  it('answers not found while the threads setting is off', async () => {
    const response = await routeHandler(
      createMockContext({ featureFlagEnabled: false }) as any,
      createRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(404);
    expect(createThread).not.toHaveBeenCalled();
  });

  it('creates the thread without starting a run', async () => {
    const response = await routeHandler(
      createMockContext() as any,
      createRequest({ cut_event_id: 'r1::execution_terminated' }),
      kibanaResponseFactory
    );

    expect(createThread).toHaveBeenCalledWith(
      {
        parentConversationId: 'parent-1',
        threadId: THREAD_ID,
        cutEventId: 'r1::execution_terminated',
      },
      { source: 'http_api' }
    );
    expect(executeAgent).not.toHaveBeenCalled();
    expect(response.payload).toEqual(thread);
  });

  it('lets the server choose the id, and passes the title', async () => {
    await routeHandler(
      createMockContext() as any,
      httpServerMock.createKibanaRequest({
        method: 'post',
        path: THREAD_PATH,
        params: { parent_conversation_id: 'parent-1' },
        body: { title: 'Side question' },
      }),
      kibanaResponseFactory
    );

    expect(createThread).toHaveBeenCalledWith(
      { parentConversationId: 'parent-1', title: 'Side question' },
      { source: 'http_api' }
    );
  });

  it('answers conflict on a resend', async () => {
    createThread.mockRejectedValue(
      createConversationAlreadyExistsError({ conversationId: THREAD_ID })
    );

    const response = await routeHandler(
      createMockContext() as any,
      createRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(409);
    expect(executeAgent).not.toHaveBeenCalled();
  });

  it('lists the threads of the parent', async () => {
    const response = await listHandler(
      createMockContext() as any,
      createListRequest(),
      kibanaResponseFactory
    );

    expect(listThreads).toHaveBeenCalledWith('parent-1');
    expect(response.status).toBe(200);
    expect(response.payload).toEqual(threads);
  });

  it('answers not found to a list while the threads setting is off', async () => {
    const response = await listHandler(
      createMockContext({ featureFlagEnabled: false }) as any,
      createListRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(404);
    expect(listThreads).not.toHaveBeenCalled();
  });
});

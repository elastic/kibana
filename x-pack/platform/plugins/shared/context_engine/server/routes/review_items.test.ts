/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IRouter, RequestHandler } from '@kbn/core/server';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import {
  AI_INDEX_REVIEW_ITEMS_PATH,
  AI_INDEX_REVIEW_ITEM_PATH,
  AI_INDEX_REVIEW_ITEM_RESOLVE_PATH,
} from '../../common/constants';
import { apiPrivileges } from '../../common/features';
import { AiIndexNotFoundError } from '../ai_indices/errors/ai_index_not_found_error';
import type { AiIndexService } from '../ai_indices/service';
import {
  getReviewItemOutcome,
  listReviewItems,
  resolveReviewItem,
} from '../maintenance/review_queue';
import { ProposalsError, type ProposalsProvider } from '../proposals/provider';
import type { SessionMemoryService } from '../session_memory/types';
import { registerReviewItemRoutes } from './review_items';

jest.mock('../maintenance/review_queue', () => ({
  listReviewItems: jest.fn(),
  getReviewItemOutcome: jest.fn(),
  resolveReviewItem: jest.fn(),
}));

interface RegisteredRoute {
  config: {
    path: string;
    access: string;
    security: { authz: { requiredPrivileges: string[] } };
  };
  handler: RequestHandler;
}

const params = { aiIndexId: 'support', reviewItemId: 'p-1' };

describe('review item routes', () => {
  let routes: Record<string, RegisteredRoute>;
  let response: ReturnType<typeof httpServerMock.createResponseFactory>;
  let provider: ProposalsProvider | undefined;
  let memoryEnabled: boolean;
  const getAiIndex = jest.fn();
  const auditLog = jest.fn();

  const createContext = () =>
    ({
      core: Promise.resolve({
        uiSettings: { client: { get: jest.fn().mockResolvedValue(true) } },
        elasticsearch: { client: { asCurrentUser: {} } },
        security: { audit: { logger: { log: auditLog } } },
      }),
    }) as unknown as Parameters<RequestHandler>[0];

  const callRoute = async (method: string, path: string, request: Record<string, unknown>) =>
    routes[`${method}:${path}`].handler(
      createContext(),
      httpServerMock.createKibanaRequest(request),
      response
    );

  beforeEach(() => {
    jest.resetAllMocks();
    routes = {};
    memoryEnabled = true;
    provider = {
      create: jest.fn(),
      listPending: jest.fn(),
      get: jest.fn(),
      revise: jest.fn(),
      approve: jest.fn(),
      dismiss: jest.fn(),
    };
    response = httpServerMock.createResponseFactory();
    getAiIndex.mockResolvedValue({ id: 'support', dest: { type: 'index', value: 'ai-support' } });

    const createVersionedRoute = (method: string) => (config: RegisteredRoute['config']) => ({
      addVersion: (_: unknown, handler: RequestHandler) => {
        routes[`${method}:${config.path}`] = { config, handler };
      },
    });

    registerReviewItemRoutes({
      router: {
        versioned: {
          get: jest.fn(createVersionedRoute('GET')),
          post: jest.fn(createVersionedRoute('POST')),
        },
      } as unknown as IRouter,
      logger: loggingSystemMock.createLogger(),
      getAiIndexService: () => ({ get: getAiIndex }) as unknown as AiIndexService,
      getProposalsProvider: () => provider,
      getSessionMemoryService: async () => ({}) as unknown as SessionMemoryService,
      getSpaces: async () => undefined,
      isMemoryEnabled: async () => memoryEnabled,
    });
  });

  it('reads with the Context Engine read privilege and resolves with the write privilege', () => {
    expect(routes[`GET:${AI_INDEX_REVIEW_ITEMS_PATH}`].config).toMatchObject({
      access: 'internal',
      security: { authz: { requiredPrivileges: [apiPrivileges.readContextEngine] } },
    });
    expect(routes[`GET:${AI_INDEX_REVIEW_ITEM_PATH}`].config).toMatchObject({
      access: 'internal',
      security: { authz: { requiredPrivileges: [apiPrivileges.readContextEngine] } },
    });
    expect(routes[`POST:${AI_INDEX_REVIEW_ITEM_RESOLVE_PATH}`].config).toMatchObject({
      access: 'internal',
      security: { authz: { requiredPrivileges: [apiPrivileges.writeContextEngine] } },
    });
  });

  it.each([
    ['memory is off', () => (memoryEnabled = false)],
    ['proposals are not available', () => (provider = undefined)],
  ])('returns 404 on every route while %s', async (_, turnOff) => {
    turnOff();

    await callRoute('GET', AI_INDEX_REVIEW_ITEMS_PATH, { params });
    await callRoute('GET', AI_INDEX_REVIEW_ITEM_PATH, { params });
    await callRoute('POST', AI_INDEX_REVIEW_ITEM_RESOLVE_PATH, {
      params,
      body: { keep_id: 'f-new' },
    });

    expect(response.notFound).toHaveBeenCalledTimes(3);
    expect(getAiIndex).not.toHaveBeenCalled();
  });

  it('lists the review items of the AI index in the current space', async () => {
    jest.mocked(listReviewItems).mockResolvedValue({ items: [], total: 0 });

    await callRoute('GET', AI_INDEX_REVIEW_ITEMS_PATH, { params });

    expect(getAiIndex).toHaveBeenCalledWith('support', 'default');
    expect(listReviewItems).toHaveBeenCalledWith(
      expect.objectContaining({ provider, aiIndexId: 'support', spaceId: 'default' }),
      expect.objectContaining({ latestByIds: expect.any(Function) })
    );
    expect(response.ok).toHaveBeenCalledWith({ body: { items: [], total: 0 } });
  });

  it('returns 404 for an AI index that does not exist in the space', async () => {
    getAiIndex.mockRejectedValue(new AiIndexNotFoundError('support'));

    await callRoute('GET', AI_INDEX_REVIEW_ITEMS_PATH, { params });

    expect(response.notFound).toHaveBeenCalled();
    expect(listReviewItems).not.toHaveBeenCalled();
  });

  it.each([
    ['forbidden', 403],
    ['not_found', 404],
    ['conflict', 409],
    ['invalid', 400],
  ] as const)('answers a %s refusal with %d', async (reason, statusCode) => {
    jest.mocked(resolveReviewItem).mockRejectedValue(new ProposalsError(reason, 'refused'));

    await callRoute('POST', AI_INDEX_REVIEW_ITEM_RESOLVE_PATH, {
      params,
      body: { keep_id: 'f-new' },
    });

    expect(response.customError).toHaveBeenCalledWith({ statusCode, body: { message: 'refused' } });
  });

  it('reads where a review item stands', async () => {
    jest.mocked(getReviewItemOutcome).mockResolvedValue({ outcome: 'resolved' });

    await callRoute('GET', AI_INDEX_REVIEW_ITEM_PATH, { params });

    expect(getReviewItemOutcome).toHaveBeenCalledWith(
      expect.objectContaining({ aiIndexId: 'support' }),
      'p-1'
    );
    expect(response.ok).toHaveBeenCalledWith({ body: { outcome: 'resolved' } });
  });

  it('returns 404 for a review item the AI index does not have', async () => {
    jest.mocked(getReviewItemOutcome).mockResolvedValue(undefined);

    await callRoute('GET', AI_INDEX_REVIEW_ITEM_PATH, { params });

    expect(response.notFound).toHaveBeenCalledWith({
      body: { message: "AI index 'support' has no review item 'p-1'" },
    });
  });

  it('resolves a review item with the picked fact, and audits it', async () => {
    jest.mocked(resolveReviewItem).mockResolvedValue({ id: 'p-2' });

    await callRoute('POST', AI_INDEX_REVIEW_ITEM_RESOLVE_PATH, {
      params,
      body: { keep_id: 'f-old' },
    });

    expect(resolveReviewItem).toHaveBeenCalledWith(
      expect.objectContaining({ provider, aiIndexId: 'support', spaceId: 'default' }),
      'p-1',
      'f-old'
    );
    expect(auditLog).toHaveBeenCalledTimes(1);
    expect(response.ok).toHaveBeenCalledWith({ body: { id: 'p-2' } });
  });
});

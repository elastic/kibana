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
  AI_INDEX_REVIEW_ITEMS_RESOLVE_PATH,
} from '../../common/constants';
import { apiPrivileges } from '../../common/features';
import { AiIndexNotFoundError } from '../ai_indices/errors';
import type { AiIndexService } from '../ai_indices/service';
import { createMaintenanceReader } from '../maintenance/reader';
import { resolveReviewItems } from '../maintenance/resolve_review_items';
import { listReviewItems } from '../maintenance/review_items';
import type { SessionMemoryService } from '../session_memory/types';
import { registerReviewItemRoutes } from './review_items';
import {
  listReviewItemsQuerySchema,
  resolveReviewItemsBodySchema,
} from './schemas/review_items_schema';

jest.mock('../maintenance/reader', () => ({ createMaintenanceReader: jest.fn() }));
jest.mock('../maintenance/review_items', () => ({ listReviewItems: jest.fn() }));
jest.mock('../maintenance/resolve_review_items', () => ({ resolveReviewItems: jest.fn() }));

interface RouteConfig {
  path: string;
  access: string;
  security: unknown;
}

describe('review item routes', () => {
  const dest = { type: 'index' as const, value: 'ai-index-idx-a' };
  const esClient = { name: 'asCurrentUser' };
  const reader = { name: 'reader' };
  const routes = new Map<string, { config: RouteConfig; handler: RequestHandler }>();
  let aiIndexService: { get: jest.Mock };
  let auditLogger: { log: jest.Mock };
  let enabled: boolean;
  let memoryEnabled: boolean;

  const call = async (
    path: string,
    { query, body }: { query?: Record<string, unknown>; body?: Record<string, unknown> } = {}
  ) => {
    const response = httpServerMock.createResponseFactory();
    const ctx = {
      core: Promise.resolve({
        uiSettings: { client: { get: async () => enabled } },
        elasticsearch: { client: { asCurrentUser: esClient } },
        security: { audit: { logger: auditLogger } },
      }),
    };
    await routes
      .get(path)!
      .handler(
        ctx as unknown as Parameters<RequestHandler>[0],
        httpServerMock.createKibanaRequest({ params: { aiIndexId: 'a' }, query, body }),
        response
      );
    return response;
  };

  const auditedActions = (): Array<[string | undefined, string | undefined, string | undefined]> =>
    auditLogger.log.mock.calls.map(([{ event, kibana }]) => [
      event?.action,
      kibana?.saved_object?.id,
      event?.outcome,
    ]);

  beforeEach(() => {
    jest.clearAllMocks();
    routes.clear();
    enabled = true;
    memoryEnabled = true;
    aiIndexService = { get: jest.fn().mockResolvedValue({ id: 'a', dest }) };
    auditLogger = { log: jest.fn() };
    jest.mocked(createMaintenanceReader).mockReturnValue(reader as never);
    const register = (config: RouteConfig) => ({
      addVersion: (_: unknown, handler: RequestHandler) => {
        routes.set(config.path, { config, handler });
      },
    });
    registerReviewItemRoutes({
      router: { versioned: { get: register, post: register } } as unknown as IRouter,
      logger: loggingSystemMock.createLogger(),
      getAiIndexService: () => aiIndexService as unknown as AiIndexService,
      getSessionMemoryService: async () => ({}) as SessionMemoryService,
      isMemoryEnabled: async () => memoryEnabled,
      getSpaces: async () => undefined,
    });
  });

  it('lists with the read privilege and resolves with the write privilege', () => {
    expect(routes.get(AI_INDEX_REVIEW_ITEMS_PATH)?.config).toMatchObject({
      path: '/internal/context_engine/ai_index/{aiIndexId}/review_items',
      access: 'internal',
      security: { authz: { requiredPrivileges: [apiPrivileges.readContextEngine] } },
    });
    expect(routes.get(AI_INDEX_REVIEW_ITEMS_RESOLVE_PATH)?.config).toMatchObject({
      path: '/internal/context_engine/ai_index/{aiIndexId}/review_items/_resolve',
      access: 'internal',
      security: { authz: { requiredPrivileges: [apiPrivileges.writeContextEngine] } },
    });
  });

  describe.each([
    [AI_INDEX_REVIEW_ITEMS_PATH, { query: { size: 50 } }],
    [AI_INDEX_REVIEW_ITEMS_RESOLVE_PATH, { body: { items: [{ id: 'r', decision: 'dismiss' }] } }],
  ])('%s', (path, input) => {
    it('returns 404 while the Context Engine setting or memory is off', async () => {
      memoryEnabled = false;
      expect((await call(path, input)).notFound).toHaveBeenCalled();

      memoryEnabled = true;
      enabled = false;
      expect((await call(path, input)).notFound).toHaveBeenCalled();
      expect(aiIndexService.get).not.toHaveBeenCalled();
    });

    it('returns 404 when the AI Index does not exist', async () => {
      aiIndexService.get.mockRejectedValue(new AiIndexNotFoundError('a'));

      expect((await call(path, input)).notFound).toHaveBeenCalled();
    });
  });

  it('lists the review items of the space as the current user', async () => {
    const page = { items: [], next_after: 'review-9' };
    jest.mocked(listReviewItems).mockResolvedValue(page);

    const response = await call(AI_INDEX_REVIEW_ITEMS_PATH, {
      query: { size: 20, after: 'review-1' },
    });

    expect(aiIndexService.get).toHaveBeenCalledWith('a', 'default');
    expect(createMaintenanceReader).toHaveBeenCalledWith(
      expect.objectContaining({ esClient, dest, spaceId: 'default', aiIndexId: 'a' })
    );
    expect(listReviewItems).toHaveBeenCalledWith({
      reader,
      spaceId: 'default',
      size: 20,
      after: 'review-1',
    });
    expect(response.ok).toHaveBeenCalledWith({ body: page });
  });

  it('resolves as the current user, answers one result per item and audits what changed', async () => {
    const items = [
      { id: 'review-1', decision: 'accept' },
      { id: 'review-2', decision: 'dismiss' },
      { id: 'review-3', decision: 'keep', keep_id: 'f-3' },
      { id: 'review-4', decision: 'accept' },
    ];
    const results = [
      { id: 'review-1', status: 'resolved', kept_id: 'f-new', tombstoned_ids: ['f-old'] },
      { id: 'review-2', status: 'dismissed' },
      { id: 'review-3', status: 'failed', reason: 'ES is down' },
      { id: 'review-4', status: 'stale', reason: 'one of its items no longer exists' },
    ];
    jest.mocked(resolveReviewItems).mockResolvedValue(results as never);

    const response = await call(AI_INDEX_REVIEW_ITEMS_RESOLVE_PATH, { body: { items } });

    expect(resolveReviewItems).toHaveBeenCalledWith(
      {
        esClient,
        reader,
        aiIndexId: 'a',
        dest,
        spaceId: 'default',
        writer: { uri: 'api://context_engine.ki.review', metadata: { space_id: 'default' } },
      },
      items
    );
    expect(response.ok).toHaveBeenCalledWith({ body: { results } });
    expect(auditedActions()).toEqual([
      ['ki_update', 'f-new', 'success'],
      ['ki_delete', 'f-old', 'success'],
      ['ki_delete', 'review-1', 'success'],
      ['ki_delete', 'review-2', 'success'],
      ['ki_update', 'review-3', 'failure'],
    ]);
  });

  describe('schemas', () => {
    it('bounds the page of a list', () => {
      expect(listReviewItemsQuerySchema.validate({})).toEqual({ size: 50 });
      expect(() => listReviewItemsQuerySchema.validate({ size: 101 })).toThrow();
      expect(() => listReviewItemsQuerySchema.validate({ size: 1.5 })).toThrow();
    });

    it('bounds the decisions of a resolve', () => {
      const item = { id: 'review-1', decision: 'accept' };

      expect(resolveReviewItemsBodySchema.validate({ items: [item] })).toEqual({ items: [item] });
      expect(() => resolveReviewItemsBodySchema.validate({ items: [] })).toThrow();
      expect(() =>
        resolveReviewItemsBodySchema.validate({ items: new Array(101).fill(item) })
      ).toThrow();
      expect(() =>
        resolveReviewItemsBodySchema.validate({ items: [{ ...item, decision: 'merge' }] })
      ).toThrow();
    });
  });
});

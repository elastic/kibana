/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  coreMock,
  httpServerMock,
  httpServiceMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import {
  AI_INDEX_INTERNAL_API_VERSION,
  AI_INDEX_REVIEW_ITEMS_PATH,
  AI_INDEX_REVIEW_ITEM_PATH,
  AI_INDEX_REVIEW_ITEM_RESOLVE_PATH,
} from '../../common/constants';
import { apiPrivileges } from '../../common/features';
import { AiIndexNotFoundError } from '../ai_indices/errors/ai_index_not_found_error';
import {
  getReviewItemOutcome,
  listReviewItems,
  resolveReviewItem,
} from '../maintenance/review_queue';
import { ProposalsError, type ProposalsProvider } from '../proposals/provider';
import { registerReviewItemRoutes } from './review_items';

jest.mock('../maintenance/review_queue', () => ({
  listReviewItems: jest.fn(),
  getReviewItemOutcome: jest.fn(),
  resolveReviewItem: jest.fn(),
}));

const params = { aiIndexId: 'support', reviewItemId: 'p-1' };

describe('review item routes', () => {
  let router: ReturnType<typeof httpServiceMock.createRouter>;
  let core: ReturnType<typeof coreMock.createRequestHandlerContext>;
  let response: ReturnType<typeof httpServerMock.createResponseFactory>;
  let provider: ProposalsProvider | undefined;
  let memoryEnabled: boolean;
  const getAiIndex = jest.fn();

  const routeOf = (method: 'get' | 'post', path: string) => router.versioned.getRoute(method, path);

  const callRoute = async (
    method: 'get' | 'post',
    path: string,
    request: Record<string, unknown>
  ) =>
    routeOf(method, path).versions[AI_INDEX_INTERNAL_API_VERSION].handler(
      coreMock.createCustomRequestHandlerContext({ core }),
      httpServerMock.createKibanaRequest(request),
      response
    );

  beforeEach(() => {
    jest.resetAllMocks();
    memoryEnabled = true;
    provider = {
      create: jest.fn(),
      listPending: jest.fn(),
      get: jest.fn(),
      revise: jest.fn(),
      approve: jest.fn(),
      dismiss: jest.fn(),
    };
    router = httpServiceMock.createRouter();
    core = coreMock.createRequestHandlerContext();
    core.uiSettings.client.get.mockResolvedValue(true);
    response = httpServerMock.createResponseFactory();
    getAiIndex.mockResolvedValue({ id: 'support', dest: { type: 'index', value: 'ai-support' } });

    registerReviewItemRoutes({
      router,
      logger: loggingSystemMock.createLogger(),
      getAiIndexService: () => ({ get: getAiIndex }),
      getProposalsProvider: () => provider,
      getSessionMemoryService: jest.fn(),
      getSpaces: async () => undefined,
      isMemoryEnabled: async () => memoryEnabled,
    });
  });

  it('reads with the Context Engine read privilege and resolves with the write privilege', () => {
    expect(routeOf('get', AI_INDEX_REVIEW_ITEMS_PATH).config).toMatchObject({
      access: 'internal',
      security: { authz: { requiredPrivileges: [apiPrivileges.readContextEngine] } },
    });
    expect(routeOf('get', AI_INDEX_REVIEW_ITEM_PATH).config).toMatchObject({
      access: 'internal',
      security: { authz: { requiredPrivileges: [apiPrivileges.readContextEngine] } },
    });
    expect(routeOf('post', AI_INDEX_REVIEW_ITEM_RESOLVE_PATH).config).toMatchObject({
      access: 'internal',
      security: { authz: { requiredPrivileges: [apiPrivileges.writeContextEngine] } },
    });
  });

  it.each([
    ['memory is off', () => (memoryEnabled = false)],
    ['proposals are not available', () => (provider = undefined)],
  ])('returns 404 on every route while %s', async (_, turnOff) => {
    turnOff();

    await callRoute('get', AI_INDEX_REVIEW_ITEMS_PATH, { params });
    await callRoute('get', AI_INDEX_REVIEW_ITEM_PATH, { params });
    await callRoute('post', AI_INDEX_REVIEW_ITEM_RESOLVE_PATH, {
      params,
      body: { keep_id: 'f-new' },
    });

    expect(response.notFound).toHaveBeenCalledTimes(3);
    expect(getAiIndex).not.toHaveBeenCalled();
  });

  it('lists the review items of the AI index in the current space', async () => {
    jest.mocked(listReviewItems).mockResolvedValue({ items: [], total: 0 });

    await callRoute('get', AI_INDEX_REVIEW_ITEMS_PATH, { params });

    expect(getAiIndex).toHaveBeenCalledWith('support', 'default');
    expect(listReviewItems).toHaveBeenCalledWith(
      expect.objectContaining({ provider, aiIndexId: 'support', spaceId: 'default' }),
      expect.objectContaining({ latestByIds: expect.any(Function) })
    );
    expect(response.ok).toHaveBeenCalledWith({ body: { items: [], total: 0 } });
  });

  it('returns 404 for an AI index that does not exist in the space', async () => {
    getAiIndex.mockRejectedValue(new AiIndexNotFoundError('support'));

    await callRoute('get', AI_INDEX_REVIEW_ITEMS_PATH, { params });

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

    await callRoute('post', AI_INDEX_REVIEW_ITEM_RESOLVE_PATH, {
      params,
      body: { keep_id: 'f-new' },
    });

    expect(response.customError).toHaveBeenCalledWith({ statusCode, body: { message: 'refused' } });
  });

  it('reads where a review item stands', async () => {
    jest.mocked(getReviewItemOutcome).mockResolvedValue({ outcome: 'resolved' });

    await callRoute('get', AI_INDEX_REVIEW_ITEM_PATH, { params });

    expect(getReviewItemOutcome).toHaveBeenCalledWith(
      expect.objectContaining({ aiIndexId: 'support' }),
      'p-1'
    );
    expect(response.ok).toHaveBeenCalledWith({ body: { outcome: 'resolved' } });
  });

  it('returns 404 for a review item the AI index does not have', async () => {
    jest.mocked(getReviewItemOutcome).mockResolvedValue(undefined);

    await callRoute('get', AI_INDEX_REVIEW_ITEM_PATH, { params });

    expect(response.notFound).toHaveBeenCalledWith({
      body: { message: "AI index 'support' has no review item 'p-1'" },
    });
  });

  it('resolves a review item with the picked fact, and audits it', async () => {
    jest.mocked(resolveReviewItem).mockResolvedValue({ id: 'p-2' });

    await callRoute('post', AI_INDEX_REVIEW_ITEM_RESOLVE_PATH, {
      params,
      body: { keep_id: 'f-old' },
    });

    expect(resolveReviewItem).toHaveBeenCalledWith(
      expect.objectContaining({ provider, aiIndexId: 'support', spaceId: 'default' }),
      'p-1',
      'f-old'
    );
    expect(core.security.audit.logger.log).toHaveBeenCalledTimes(1);
    expect(core.security.audit.logger.log).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'User is resolving a review item of AI index [id=support]',
        event: expect.objectContaining({
          action: 'ai_index_review_item_resolve',
          outcome: 'unknown',
        }),
      })
    );
    expect(response.ok).toHaveBeenCalledWith({ body: { id: 'p-2' } });
  });

  it('audits a pick that was refused as a failure', async () => {
    jest.mocked(resolveReviewItem).mockRejectedValue(new ProposalsError('conflict', 'refused'));

    await callRoute('post', AI_INDEX_REVIEW_ITEM_RESOLVE_PATH, {
      params,
      body: { keep_id: 'f-old' },
    });

    expect(core.security.audit.logger.log).toHaveBeenCalledWith(
      expect.objectContaining({
        event: expect.objectContaining({
          action: 'ai_index_review_item_resolve',
          outcome: 'failure',
        }),
      })
    );
  });
});

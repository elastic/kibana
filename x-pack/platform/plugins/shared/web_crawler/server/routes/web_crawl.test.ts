/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ObjectType } from '@kbn/config-schema';
import {
  coreMock,
  httpServerMock,
  httpServiceMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import { mockAuthenticatedUser } from '@kbn/core-security-common/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { workflowsExtensionsMock } from '@kbn/workflows-extensions/server/mocks';
import {
  WEB_CRAWLS_PATH,
  WEB_CRAWL_CANCEL_PATH,
  WEB_CRAWL_DEFAULT_MAX_DEPTH,
  WEB_CRAWL_DEFAULT_MAX_DOCUMENTS,
  WEB_CRAWL_INDICES_PATH,
  WEB_CRAWL_INFERENCE_ENDPOINTS_PATH,
  WEB_CRAWL_MAX_DEPTH_LIMIT,
  WEB_CRAWL_MAX_DOCUMENTS_LIMIT,
  WEB_CRAWL_MAX_INDEX_NAME_LENGTH,
  WEB_CRAWL_MAX_PATH_RULES,
  WEB_CRAWL_PATH,
} from '../../common/constants';
import type { WebCrawl } from '../../common/types';
import {
  WebCrawlError,
  cancelCrawl,
  deleteCrawl,
  getCrawl,
  listCrawls,
  startCrawl,
} from '../web_crawl/crawl_service';
import { listCrawlTargetNames } from '../web_crawl/crawl_index';
import type { CrawlStorage, StoredCrawl } from '../web_crawl/crawl_storage';
import { createCrawlStorage } from '../web_crawl/crawl_storage';
import { listDocumentExtractionEndpoints } from '../web_crawl/document_extraction';
import {
  WEB_CRAWL_AUTHZ_REASON,
  getCrawlServiceDeps,
  registerWebCrawlRoutes,
  toErrorResponse,
} from './web_crawl';

jest.mock('../web_crawl/crawl_storage');
jest.mock('../web_crawl/document_extraction');
jest.mock('../web_crawl/crawl_index', () => ({
  ...jest.requireActual('../web_crawl/crawl_index'),
  listCrawlTargetNames: jest.fn(),
}));
jest.mock('../web_crawl/crawl_service', () => ({
  ...jest.requireActual('../web_crawl/crawl_service'),
  startCrawl: jest.fn(),
  getCrawl: jest.fn(),
  listCrawls: jest.fn(),
  cancelCrawl: jest.fn(),
  deleteCrawl: jest.fn(),
}));

const mockCreateCrawlStorage = jest.mocked(createCrawlStorage);
const mockStartCrawl = jest.mocked(startCrawl);
const mockGetCrawl = jest.mocked(getCrawl);
const mockListCrawls = jest.mocked(listCrawls);
const mockCancelCrawl = jest.mocked(cancelCrawl);
const mockDeleteCrawl = jest.mocked(deleteCrawl);
const mockListEndpoints = jest.mocked(listDocumentExtractionEndpoints);
const mockListIndices = jest.mocked(listCrawlTargetNames);

const CRAWL_URL = 'https://example.com/';
const ENDPOINTS = [
  { inferenceId: '.jina-reader', service: 'elastic' },
  { inferenceId: 'custom-jina', service: 'jinaai' },
];
const CRAWL_ID = 'f3b9c1de-4a55-4c4e-9a53-0d8c1f0a2b6e';

const STORED: StoredCrawl = {
  id: CRAWL_ID,
  url: CRAWL_URL,
  index_name: 'web-crawl-example.com',
  target_indices: ['web-crawl-example.com'],
  inference_id: '.jina-reader',
  status: 'running',
  max_depth: 2,
  max_documents: 500,
  started_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:03.000Z',
  documents_count: 4,
  failed_count: 1,
  requested_count: 9,
  queued_count: 20,
  started_by: 'elastic',
  include_paths: ['/docs', '/blog'],
  exclude_paths: ['/docs/internal'],
  seed_urls: ['https://example.com/blog', 'https://docs.example.org/'],
  sitemap_urls: ['https://example.com/sitemaps/docs.xml'],
  file_extensions: ['pdf'],
  skipped_robots_count: 3,
  skipped_rules_count: 12,
  purged_count: 5,
};

const WEB_CRAWL: WebCrawl = {
  id: CRAWL_ID,
  indexName: 'web-crawl-example.com',
  inferenceId: '.jina-reader',
  url: CRAWL_URL,
  status: 'running',
  maxDepth: 2,
  maxDocuments: 500,
  includePaths: ['/docs', '/blog'],
  excludePaths: ['/docs/internal'],
  seedUrls: ['https://example.com/blog', 'https://docs.example.org/'],
  sitemapUrls: ['https://example.com/sitemaps/docs.xml'],
  fileExtensions: ['pdf'],
  documentsCount: 4,
  failedCount: 1,
  requestedCount: 9,
  queuedCount: 20,
  skippedByRobotsCount: 3,
  skippedByRulesCount: 12,
  purgedCount: 5,
  startedAt: '2026-01-01T00:00:00.000Z',
  finishedAt: undefined,
  error: undefined,
  isStopping: false,
  startedBy: 'elastic',
  workflowId: undefined,
};

const createEsError = (statusCode: number) =>
  Object.assign(new Error(`status ${statusCode}`), { statusCode });

type MockResponse = ReturnType<typeof httpServerMock.createResponseFactory>;

describe('toErrorResponse', () => {
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  let response: MockResponse;

  beforeEach(() => {
    logger = loggingSystemMock.createLogger();
    response = httpServerMock.createResponseFactory();
  });

  it('exposes the message and status of a WebCrawlError', () => {
    toErrorResponse(response, logger, new WebCrawlError('Written for the user', 409), 'x');

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 409,
      body: { message: 'Written for the user' },
    });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it.each([
    ['an error without a status', new Error('secret internals'), 500],
    ['an Elasticsearch error', createEsError(403), 403],
    ['an error whose status is not an error status', createEsError(302), 500],
  ])('hides the message of %s and logs it', (_, error, statusCode) => {
    toErrorResponse(response, logger, error, 'Failed to do the thing');

    expect(response.customError).toHaveBeenCalledWith({
      statusCode,
      body: { message: 'Failed to do the thing' },
    });
    expect(logger.warn).toHaveBeenCalledWith(`Failed to do the thing: ${error.message}`);
  });
});

describe('registerWebCrawlRoutes', () => {
  let router: ReturnType<typeof httpServiceMock.createRouter>;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  let taskManager: ReturnType<typeof taskManagerMock.createStart>;
  let core: ReturnType<typeof coreMock.createRequestHandlerContext>;
  let storage: jest.Mocked<CrawlStorage>;
  let getStartServices: jest.Mock;

  const createContext = () =>
    coreMock.createCustomRequestHandlerContext({ core: Promise.resolve(core) });

  const getExpectedDeps = () => ({
    esClient: core.elasticsearch.client.asCurrentUser,
    storage,
    taskManager,
    logger,
  });

  const getRoutes = () => {
    const [startRoute, cancelRoute] = router.post.mock.calls;
    const [listRoute, getRoute, endpointsRoute, indicesRoute] = router.get.mock.calls;
    const [deleteRoute] = router.delete.mock.calls;
    return {
      startRoute,
      cancelRoute,
      listRoute,
      getRoute,
      deleteRoute,
      endpointsRoute,
      indicesRoute,
    };
  };

  const getBodySchema = () => {
    const [config] = getRoutes().startRoute;
    const { body: bodySchema } = config.validate as { body: ObjectType };
    return bodySchema;
  };

  const getParamsSchema = (route: 'getRoute' | 'cancelRoute' | 'deleteRoute') => {
    const [config] = getRoutes()[route];
    const { params } = config.validate as { params: ObjectType };
    return params;
  };

  const callStart = async (body: object = { url: CRAWL_URL, inferenceId: '.jina-reader' }) => {
    const request = httpServerMock.createKibanaRequest({ body: getBodySchema().validate(body) });
    const response = httpServerMock.createResponseFactory();
    await getRoutes().startRoute[1](createContext(), request, response);
    return { request, response };
  };

  const callList = async () => {
    const response = httpServerMock.createResponseFactory();
    await getRoutes().listRoute[1](createContext(), httpServerMock.createKibanaRequest(), response);
    return response;
  };

  const callIndices = async () => {
    const response = httpServerMock.createResponseFactory();
    await getRoutes().indicesRoute[1](
      createContext(),
      httpServerMock.createKibanaRequest(),
      response
    );
    return response;
  };

  const callEndpoints = async () => {
    const response = httpServerMock.createResponseFactory();
    await getRoutes().endpointsRoute[1](
      createContext(),
      httpServerMock.createKibanaRequest(),
      response
    );
    return response;
  };

  const callWithId = async (route: 'getRoute' | 'cancelRoute' | 'deleteRoute') => {
    const request = httpServerMock.createKibanaRequest({
      params: getParamsSchema(route).validate({ id: CRAWL_ID }),
    });
    const response = httpServerMock.createResponseFactory();
    const context = createContext();
    const { getRoute, cancelRoute, deleteRoute } = getRoutes();
    if (route === 'getRoute') {
      await getRoute[1](context, request, response);
    } else if (route === 'cancelRoute') {
      await cancelRoute[1](context, request, response);
    } else {
      await deleteRoute[1](context, request, response);
    }
    return response;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    router = httpServiceMock.createRouter();
    logger = loggingSystemMock.createLogger();
    taskManager = taskManagerMock.createStart();
    core = coreMock.createRequestHandlerContext();
    core.featureFlags.getBooleanValue.mockResolvedValue(true);
    storage = {
      create: jest.fn(),
      get: jest.fn(),
      update: jest.fn(),
      find: jest.fn(),
      findIndexNames: jest.fn(),
      delete: jest.fn(),
    };
    getStartServices = jest.fn().mockResolvedValue([coreMock.createStart(), { taskManager }, {}]);

    mockCreateCrawlStorage.mockReturnValue(storage);
    mockStartCrawl.mockResolvedValue(STORED);
    mockGetCrawl.mockResolvedValue(STORED);
    mockListCrawls.mockResolvedValue([STORED]);
    mockCancelCrawl.mockResolvedValue(STORED);
    mockDeleteCrawl.mockResolvedValue(undefined);
    mockListEndpoints.mockResolvedValue(ENDPOINTS);
    mockListIndices.mockResolvedValue(['docs', 'web-crawl-example.com']);

    registerWebCrawlRoutes(router, logger, getStartServices);
  });

  it('registers seven internal routes whose authorization is delegated to Elasticsearch', () => {
    const routes = getRoutes();

    expect(routes.startRoute[0].path).toBe('/internal/web_crawler/crawls');
    expect(routes.listRoute[0].path).toBe(WEB_CRAWLS_PATH);
    expect(routes.getRoute[0].path).toBe(WEB_CRAWL_PATH);
    expect(routes.deleteRoute[0].path).toBe(WEB_CRAWL_PATH);
    expect(routes.cancelRoute[0].path).toBe(WEB_CRAWL_CANCEL_PATH);
    expect(routes.endpointsRoute[0].path).toBe(WEB_CRAWL_INFERENCE_ENDPOINTS_PATH);
    expect(routes.indicesRoute[0].path).toBe(WEB_CRAWL_INDICES_PATH);
    expect(routes.listRoute[0].validate).toBe(false);
    expect(routes.endpointsRoute[0].validate).toBe(false);
    for (const [config] of Object.values(routes)) {
      expect(config.path).toMatch(/^\/internal\//);
      expect(config.security?.authz).toEqual({ enabled: false, reason: WEB_CRAWL_AUTHZ_REASON });
    }
  });

  describe('getCrawlServiceDeps', () => {
    it('acts on the crawled index as the user and on the crawl state as the system user', async () => {
      const deps = await getCrawlServiceDeps(createContext(), getStartServices, logger);

      expect(deps).toEqual(getExpectedDeps());
      expect(mockCreateCrawlStorage).toHaveBeenCalledWith(
        core.elasticsearch.client.asInternalUser,
        logger
      );
    });

    it('throws not found while the feature flag is off', async () => {
      core.featureFlags.getBooleanValue.mockResolvedValue(false);

      await expect(getCrawlServiceDeps(createContext(), getStartServices, logger)).rejects.toEqual(
        new WebCrawlError('Not found', 404)
      );
      expect(core.featureFlags.getBooleanValue).toHaveBeenCalledWith('webCrawler.enabled', false);
    });
  });

  describe('request validation', () => {
    const validateBody = (body: object) => () =>
      getBodySchema().validate({ inferenceId: '.jina-reader', ...body });

    it('needs a URL and an inference endpoint to start a crawl, and applies the default limits', () => {
      expect(() => getBodySchema().validate({ url: CRAWL_URL })).toThrow(/\[inferenceId\]/);
      expect(validateBody({ url: CRAWL_URL })()).toEqual({
        url: CRAWL_URL,
        inferenceId: '.jina-reader',
        maxDepth: WEB_CRAWL_DEFAULT_MAX_DEPTH,
        maxDocuments: WEB_CRAWL_DEFAULT_MAX_DOCUMENTS,
        includePaths: [],
        excludePaths: [],
        seedUrls: [],
        sitemapUrls: [],
        fileExtensions: [],
      });
    });

    it('bounds the URL and the index name', () => {
      expect(validateBody({})).toThrow(/\[url\]/);
      expect(validateBody({ url: '' })).toThrow(/minimum length/);
      expect(validateBody({ url: 'a'.repeat(2048) })).not.toThrow();
      expect(validateBody({ url: 'a'.repeat(2049) })).toThrow(/maximum length/);

      const longestName = 'a'.repeat(WEB_CRAWL_MAX_INDEX_NAME_LENGTH);
      expect(validateBody({ url: CRAWL_URL, indexName: longestName })).not.toThrow();
      expect(validateBody({ url: CRAWL_URL, indexName: `${longestName}a` })).toThrow(
        /\[indexName\].*maximum length/
      );
      expect(validateBody({ url: CRAWL_URL, indexName: '' })).toThrow(
        /\[indexName\].*minimum length/
      );
    });

    it.each([
      ['maxDepth', 0, WEB_CRAWL_MAX_DEPTH_LIMIT],
      ['maxDocuments', 1, WEB_CRAWL_MAX_DOCUMENTS_LIMIT],
    ] as const)('bounds %s to an integer from %i to %i', (key, min, max) => {
      expect(validateBody({ url: CRAWL_URL, [key]: min })).not.toThrow();
      expect(validateBody({ url: CRAWL_URL, [key]: max })).not.toThrow();
      for (const value of [min - 1, max + 1, 1.5, 'many']) {
        expect(validateBody({ url: CRAWL_URL, [key]: value })).toThrow(new RegExp(`\\[${key}\\]`));
      }
    });

    it.each(['includePaths', 'excludePaths', 'seedUrls', 'sitemapUrls', 'fileExtensions'])(
      'bounds %s with the list schema shared with the crawl task',
      (key) => {
        const tooMany = Array.from(
          { length: WEB_CRAWL_MAX_PATH_RULES + 1 },
          (_, item) => `/p${item}`
        );

        expect(validateBody({ url: CRAWL_URL, [key]: tooMany })).toThrow(new RegExp(`\\[${key}`));
        expect(validateBody({ url: CRAWL_URL, [key]: [''] })).toThrow(/minimum length/);
      }
    );

    it('bounds the inference endpoint ID', () => {
      expect(validateBody({ url: CRAWL_URL, inferenceId: 'a'.repeat(512) })).not.toThrow();
      expect(validateBody({ url: CRAWL_URL, inferenceId: 'a'.repeat(513) })).toThrow(
        /maximum length/
      );
      expect(validateBody({ url: CRAWL_URL, inferenceId: '' })).toThrow(/minimum length/);
    });

    it('rejects fields that only the server may set', () => {
      expect(validateBody({ url: CRAWL_URL, startedBy: 'someone else' })).toThrow(/\[startedBy\]/);
      expect(validateBody({ url: CRAWL_URL, workflowId: 'workflow-1' })).toThrow(/\[workflowId\]/);
    });

    it('bounds the crawl ID', () => {
      const validateParams = (params: object) => () => getParamsSchema('getRoute').validate(params);

      expect(validateParams({ id: 'a'.repeat(64) })).not.toThrow();
      expect(validateParams({ id: 'a'.repeat(65) })).toThrow(/maximum length/);
      expect(validateParams({ id: '' })).toThrow(/minimum length/);
      expect(validateParams({ id: CRAWL_ID, indexName: 'x' })).toThrow(/\[indexName\]/);
    });
  });

  it('starts the crawl with the request body and the current user, and returns it', async () => {
    core.security.authc.getCurrentUser.mockReturnValue(
      mockAuthenticatedUser({ username: 'elastic' })
    );
    const body = {
      url: CRAWL_URL,
      maxDepth: 4,
      maxDocuments: 50,
      includePaths: ['/docs', '/blog'],
      excludePaths: ['/docs/internal'],
      indexName: 'product-docs',
      inferenceId: 'custom-jina',
      seedUrls: ['https://example.com/blog', 'https://docs.example.org/'],
      sitemapUrls: ['https://example.com/sitemaps/docs.xml'],
      fileExtensions: ['pdf'],
    };

    const { request, response } = await callStart(body);

    expect(mockStartCrawl).toHaveBeenCalledWith(getExpectedDeps(), {
      request,
      ...body,
      startedBy: 'elastic',
    });
    expect(response.ok).toHaveBeenCalledWith({ body: WEB_CRAWL });
  });

  it('starts the crawl without an index or a user name when there are none', async () => {
    core.security.authc.getCurrentUser.mockReturnValue(null);

    const { response } = await callStart();

    const [, options] = mockStartCrawl.mock.calls[0];
    expect(options.startedBy).toBeUndefined();
    expect(options).not.toHaveProperty('indexName');
    expect(response.ok).toHaveBeenCalledTimes(1);
  });

  it('lists the crawls the user may see', async () => {
    mockListCrawls.mockResolvedValue([STORED, { ...STORED, id: 'crawl-2', status: 'completed' }]);

    const response = await callList();

    expect(mockListCrawls).toHaveBeenCalledWith(getExpectedDeps());
    expect(response.ok).toHaveBeenCalledWith({
      body: {
        crawls: [WEB_CRAWL, { ...WEB_CRAWL, id: 'crawl-2', status: 'completed' }],
        canSchedule: false,
      },
    });
  });

  it('offers scheduling when the workflow step is registered', async () => {
    mockListCrawls.mockResolvedValue([]);
    const workflowsExtensions = workflowsExtensionsMock.createStart();
    workflowsExtensions.hasStepDefinition.mockReturnValue(true);
    getStartServices.mockResolvedValue([
      coreMock.createStart(),
      { taskManager, workflowsExtensions },
      {},
    ]);

    const response = await callList();

    expect(workflowsExtensions.hasStepDefinition).toHaveBeenCalledWith('webCrawl.run');
    expect(response.ok).toHaveBeenCalledWith({ body: { crawls: [], canSchedule: true } });
  });

  it('lists the inference endpoints a crawl can use, as the current user', async () => {
    const response = await callEndpoints();

    expect(mockListEndpoints).toHaveBeenCalledWith(core.elasticsearch.client.asCurrentUser);
    expect(response.ok).toHaveBeenCalledWith({ body: { endpoints: ENDPOINTS } });
  });

  it('lists the indices a crawl can go into, as the current user', async () => {
    const response = await callIndices();

    expect(mockListIndices).toHaveBeenCalledWith(core.elasticsearch.client.asCurrentUser);
    expect(response.ok).toHaveBeenCalledWith({
      body: { indices: ['docs', 'web-crawl-example.com'] },
    });
  });

  it('returns a crawl', async () => {
    const response = await callWithId('getRoute');

    expect(mockGetCrawl).toHaveBeenCalledWith(getExpectedDeps(), CRAWL_ID);
    expect(response.ok).toHaveBeenCalledWith({ body: WEB_CRAWL });
  });

  it('asks a crawl to stop and returns it', async () => {
    mockCancelCrawl.mockResolvedValue({ ...STORED, cancel_requested: true });

    const response = await callWithId('cancelRoute');

    expect(mockCancelCrawl).toHaveBeenCalledWith(getExpectedDeps(), CRAWL_ID);
    expect(response.ok).toHaveBeenCalledWith({ body: { ...WEB_CRAWL, isStopping: true } });
  });

  it('deletes a crawl and returns no content', async () => {
    const response = await callWithId('deleteRoute');

    expect(mockDeleteCrawl).toHaveBeenCalledWith(getExpectedDeps(), CRAWL_ID);
    expect(response.noContent).toHaveBeenCalledTimes(1);
  });

  const SERVICES = [
    mockStartCrawl,
    mockListCrawls,
    mockGetCrawl,
    mockCancelCrawl,
    mockDeleteCrawl,
    mockListEndpoints,
    mockListIndices,
  ];

  describe.each<[string, (error: Error) => void, () => Promise<MockResponse>]>([
    [
      'start the web crawl',
      (error) => mockStartCrawl.mockRejectedValue(error),
      async () => (await callStart()).response,
    ],
    ['list the web crawls', (error) => mockListCrawls.mockRejectedValue(error), callList],
    [
      'read the web crawl',
      (error) => mockGetCrawl.mockRejectedValue(error),
      () => callWithId('getRoute'),
    ],
    [
      'stop the web crawl',
      (error) => mockCancelCrawl.mockRejectedValue(error),
      () => callWithId('cancelRoute'),
    ],
    [
      'delete the web crawl',
      (error) => mockDeleteCrawl.mockRejectedValue(error),
      () => callWithId('deleteRoute'),
    ],
    [
      'list the inference endpoints',
      (error) => mockListEndpoints.mockRejectedValue(error),
      callEndpoints,
    ],
    ['list the indices', (error) => mockListIndices.mockRejectedValue(error), callIndices],
  ])('failing to %s', (action, rejectWith, callRoute) => {
    it('answers not found, without acting, while the feature flag is off', async () => {
      core.featureFlags.getBooleanValue.mockResolvedValue(false);

      const response = await callRoute();

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 404,
        body: { message: 'Not found' },
      });
      for (const service of SERVICES) {
        expect(service).not.toHaveBeenCalled();
      }
    });

    it('returns the status and message of an error written for the user', async () => {
      const message = 'Missing the write privilege on web-crawl-example.com';
      rejectWith(new WebCrawlError(message, 403));

      const response = await callRoute();

      expect(response.customError).toHaveBeenCalledWith({ statusCode: 403, body: { message } });
      expect(response.ok).not.toHaveBeenCalled();
      expect(response.noContent).not.toHaveBeenCalled();
    });

    it('hides any other failure behind a generic message and logs it', async () => {
      rejectWith(createEsError(503));

      const response = await callRoute();

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 503,
        body: { message: `Failed to ${action}` },
      });
      expect(logger.warn).toHaveBeenCalledWith(`Failed to ${action}: status 503`);
    });
  });
});

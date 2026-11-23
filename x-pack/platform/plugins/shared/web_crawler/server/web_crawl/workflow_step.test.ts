/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { ElasticsearchClientMock } from '@kbn/core/server/mocks';
import {
  coreMock,
  elasticsearchServiceMock,
  httpServerMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import {
  WEB_CRAWL_DEFAULT_MAX_DEPTH,
  WEB_CRAWL_DEFAULT_MAX_DOCUMENTS,
  WEB_CRAWL_FILE_EXTENSIONS,
  WEB_CRAWL_MAX_DEPTH_LIMIT,
  WEB_CRAWL_MAX_INDEX_NAME_LENGTH,
  WEB_CRAWL_MAX_PATH_RULES,
  WEB_CRAWL_MAX_PATH_RULE_LENGTH,
  WEB_CRAWL_MAX_SEED_URLS,
  WEB_CRAWL_MAX_SITEMAP_URLS,
  WEB_CRAWL_MAX_URL_LENGTH,
} from '../../common/constants';
import {
  WEB_CRAWL_STEP_ID,
  webCrawlStepCommonDefinition,
  webCrawlStepInputSchema,
  webCrawlStepOutputSchema,
} from '../../common/web_crawl_step';
import { WebCrawlError, cancelCrawl, getCrawl, startCrawl } from './crawl_service';
import type { CrawlStorage, StoredCrawl } from './crawl_storage';
import { createCrawlStorage } from './crawl_storage';
import { getWebCrawlStepDefinition } from './workflow_step';

jest.mock('./crawl_storage');
jest.mock('./crawl_service', () => ({
  ...jest.requireActual('./crawl_service'),
  startCrawl: jest.fn(),
  getCrawl: jest.fn(),
  cancelCrawl: jest.fn(),
}));

const mockCreateCrawlStorage = jest.mocked(createCrawlStorage);
const mockStartCrawl = jest.mocked(startCrawl);
const mockGetCrawl = jest.mocked(getCrawl);
const mockCancelCrawl = jest.mocked(cancelCrawl);

const CRAWL_URL = 'https://example.com/';
const CRAWL_ID = 'crawl-1';
const WORKFLOW_ID = 'workflow-1';

const RUNNING: StoredCrawl = {
  id: CRAWL_ID,
  url: CRAWL_URL,
  index_name: 'web-crawl-example.com',
  target_indices: ['web-crawl-example.com'],
  status: 'running',
  max_depth: 2,
  max_documents: 500,
  started_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:03.000Z',
  documents_count: 4,
  failed_count: 1,
  requested_count: 9,
  queued_count: 20,
  include_paths: [],
  exclude_paths: [],
  seed_urls: [],
  sitemap_urls: [],
  file_extensions: [],
  skipped_robots_count: 0,
  skipped_rules_count: 0,
  purged_count: 0,
};

type StepDefinition = ReturnType<typeof getWebCrawlStepDefinition>;
type StartContext = Parameters<NonNullable<StepDefinition['start']>>[0];
type PollContext = Parameters<StepDefinition['poll']>[0];
type StepInput = StartContext['input'];
type StepState = PollContext['state'];

describe('getWebCrawlStepDefinition', () => {
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  let coreStart: ReturnType<typeof coreMock.createStart>;
  let taskManager: ReturnType<typeof taskManagerMock.createStart>;
  let scopedEsClient: ElasticsearchClientMock;
  let storage: jest.Mocked<CrawlStorage>;
  let fakeRequest: KibanaRequest;
  let getStartServices: jest.Mock;
  let definition: StepDefinition;

  const createStartContext = (input: StepInput = { url: CRAWL_URL }) =>
    ({
      input,
      rawInput: input,
      config: {},
      contextManager: {
        getContext: jest.fn().mockReturnValue({
          workflow: { id: WORKFLOW_ID },
          execution: { id: 'execution-1', executedBy: 'elastic' },
        }),
        getScopedEsClient: jest.fn().mockReturnValue(scopedEsClient),
        getFakeRequest: jest.fn().mockReturnValue(fakeRequest),
        renderInputTemplate: jest.fn(),
      },
      logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
      abortSignal: new AbortController().signal,
      stepId: 'crawl',
      stepType: WEB_CRAWL_STEP_ID,
    }) as unknown as StartContext;

  const createPollContext = (state: StepState): PollContext => ({
    ...createStartContext(),
    state,
    attempt: 0,
  });

  const getExpectedDeps = () => ({ esClient: scopedEsClient, storage, taskManager, logger });

  const start = (input?: StepInput) => {
    if (!definition.start) {
      throw new Error('Expected the step to define a start phase');
    }
    return definition.start(createStartContext(input));
  };

  const poll = (state: StepState = { crawl_id: CRAWL_ID }) =>
    definition.poll(createPollContext(state));

  beforeEach(() => {
    jest.clearAllMocks();
    logger = loggingSystemMock.createLogger();
    coreStart = coreMock.createStart();
    taskManager = taskManagerMock.createStart();
    scopedEsClient = elasticsearchServiceMock.createElasticsearchClient();
    fakeRequest = httpServerMock.createKibanaRequest();
    storage = {
      create: jest.fn(),
      get: jest.fn(),
      update: jest.fn(),
      find: jest.fn(),
      findIndexNames: jest.fn(),
      delete: jest.fn(),
    };
    getStartServices = jest.fn().mockResolvedValue([coreStart, { taskManager }, {}]);

    mockCreateCrawlStorage.mockReturnValue(storage);
    mockStartCrawl.mockResolvedValue(RUNNING);
    mockGetCrawl.mockResolvedValue(RUNNING);
    mockCancelCrawl.mockResolvedValue({ ...RUNNING, cancel_requested: true });

    definition = getWebCrawlStepDefinition({ getStartServices, logger });
  });

  it('extends the common step definition and polls for longer than the crawl task may run', () => {
    expect(definition.id).toBe('webCrawl.run');
    expect(definition).toEqual(expect.objectContaining(webCrawlStepCommonDefinition));
    expect(definition.policy).toEqual({ strategy: 'fixed', intervalMs: 15_000 });
    expect(definition.ceilings).toEqual({ maxAttempts: 300, maxWaitMs: 15_000 });
    expect(getStartServices).not.toHaveBeenCalled();
  });

  describe('input', () => {
    const isValidInput = (input: Record<string, string | number | string[]>) =>
      webCrawlStepInputSchema.safeParse(input).success;

    it('needs nothing but a URL', () => {
      expect(webCrawlStepInputSchema.parse({ url: CRAWL_URL })).toEqual({ url: CRAWL_URL });
      expect(isValidInput({})).toBe(false);
    });

    it.each([
      ['include_paths', WEB_CRAWL_MAX_PATH_RULES, WEB_CRAWL_MAX_PATH_RULE_LENGTH],
      ['exclude_paths', WEB_CRAWL_MAX_PATH_RULES, WEB_CRAWL_MAX_PATH_RULE_LENGTH],
      ['seed_urls', WEB_CRAWL_MAX_SEED_URLS, WEB_CRAWL_MAX_URL_LENGTH],
      ['sitemap_urls', WEB_CRAWL_MAX_SITEMAP_URLS, WEB_CRAWL_MAX_URL_LENGTH],
    ])('bounds %s to %i items of 1 to %i characters', (key, maxSize, maxLength) => {
      const toItems = (count: number): string[] =>
        Array.from({ length: count }, (_, item) => `/p${item}`);

      expect(isValidInput({ url: CRAWL_URL, [key]: toItems(maxSize) })).toBe(true);
      expect(isValidInput({ url: CRAWL_URL, [key]: toItems(maxSize + 1) })).toBe(false);
      expect(isValidInput({ url: CRAWL_URL, [key]: ['a'.repeat(maxLength)] })).toBe(true);
      expect(isValidInput({ url: CRAWL_URL, [key]: ['a'.repeat(maxLength + 1)] })).toBe(false);
      expect(isValidInput({ url: CRAWL_URL, [key]: [''] })).toBe(false);
    });

    it('takes only the file extensions a crawl can read', () => {
      expect(
        isValidInput({ url: CRAWL_URL, file_extensions: [...WEB_CRAWL_FILE_EXTENSIONS] })
      ).toBe(true);
      expect(isValidInput({ url: CRAWL_URL, file_extensions: ['pdf', 'zip'] })).toBe(false);
      expect(isValidInput({ url: CRAWL_URL, file_extensions: ['.pdf'] })).toBe(false);
      expect(isValidInput({ url: CRAWL_URL, file_extensions: 'pdf' })).toBe(false);
    });

    it('bounds the index name and the limits', () => {
      const longestName = 'a'.repeat(WEB_CRAWL_MAX_INDEX_NAME_LENGTH);

      expect(isValidInput({ url: CRAWL_URL, index_name: longestName })).toBe(true);
      expect(isValidInput({ url: CRAWL_URL, index_name: `${longestName}a` })).toBe(false);
      expect(isValidInput({ url: CRAWL_URL, index_name: '' })).toBe(false);
      expect(isValidInput({ url: CRAWL_URL, max_depth: WEB_CRAWL_MAX_DEPTH_LIMIT })).toBe(true);
      expect(isValidInput({ url: CRAWL_URL, max_depth: WEB_CRAWL_MAX_DEPTH_LIMIT + 1 })).toBe(
        false
      );
      expect(isValidInput({ url: CRAWL_URL, max_documents: 0 })).toBe(false);
      expect(isValidInput({ url: CRAWL_URL, max_documents: 1.5 })).toBe(false);
    });
  });

  describe('start', () => {
    it('starts the crawl as the user of the workflow and keeps its ID as state', async () => {
      await expect(
        start({
          url: CRAWL_URL,
          max_depth: 4,
          max_documents: 50,
          include_paths: ['/docs', '/blog'],
          exclude_paths: ['/docs/internal'],
          index_name: 'product-docs',
          inference_id: 'custom-jina',
          seed_urls: ['https://docs.example.org/'],
          sitemap_urls: ['https://example.com/sitemaps/docs.xml'],
          file_extensions: ['pdf', 'docx'],
        })
      ).resolves.toEqual({ state: { crawl_id: CRAWL_ID } });

      expect(mockStartCrawl).toHaveBeenCalledWith(getExpectedDeps(), {
        request: fakeRequest,
        url: CRAWL_URL,
        maxDepth: 4,
        maxDocuments: 50,
        includePaths: ['/docs', '/blog'],
        excludePaths: ['/docs/internal'],
        indexName: 'product-docs',
        inferenceId: 'custom-jina',
        seedUrls: ['https://docs.example.org/'],
        sitemapUrls: ['https://example.com/sitemaps/docs.xml'],
        fileExtensions: ['pdf', 'docx'],
        startedBy: 'elastic',
        workflowId: WORKFLOW_ID,
      });
      expect(mockCreateCrawlStorage).toHaveBeenCalledWith(
        coreStart.elasticsearch.client.asInternalUser,
        logger
      );
    });

    it('applies the default limits and leaves the rest to the crawl service when given only a URL', async () => {
      await start({ url: CRAWL_URL });

      expect(mockStartCrawl).toHaveBeenCalledWith(getExpectedDeps(), {
        request: fakeRequest,
        url: CRAWL_URL,
        maxDepth: WEB_CRAWL_DEFAULT_MAX_DEPTH,
        maxDocuments: WEB_CRAWL_DEFAULT_MAX_DOCUMENTS,
        includePaths: undefined,
        excludePaths: undefined,
        indexName: undefined,
        inferenceId: undefined,
        seedUrls: undefined,
        sitemapUrls: undefined,
        fileExtensions: undefined,
        startedBy: 'elastic',
        workflowId: WORKFLOW_ID,
      });
    });

    it('fails with the error of the crawl service', async () => {
      const error = new WebCrawlError('A crawl into product-docs is already running', 409);
      mockStartCrawl.mockRejectedValue(error);

      await expect(start()).rejects.toBe(error);
    });
  });

  describe('poll', () => {
    it('reads the crawl as the user of the workflow and keeps polling while it is running', async () => {
      await expect(poll()).resolves.toBeUndefined();

      expect(mockGetCrawl).toHaveBeenCalledWith(getExpectedDeps(), CRAWL_ID);
    });

    it.each(['completed', 'canceled'] as const)(
      'returns the outcome of a %s crawl',
      async (status) => {
        mockGetCrawl.mockResolvedValue({
          ...RUNNING,
          status,
          documents_count: 42,
          failed_count: 3,
          purged_count: 5,
        });

        const result = await poll();

        expect(result).toEqual({
          output: {
            crawl_id: CRAWL_ID,
            index_name: 'web-crawl-example.com',
            status,
            documents_count: 42,
            failed_count: 3,
            purged_count: 5,
          },
        });
        expect(webCrawlStepOutputSchema.safeParse(result?.output).success).toBe(true);
      }
    );

    it('reports no removed pages for a crawl that recorded none', async () => {
      mockGetCrawl.mockResolvedValue({ ...RUNNING, status: 'completed' });

      const result = await poll();

      expect(result?.output?.purged_count).toBe(0);
    });

    it('fails the step with the error of a failed crawl, or a fallback when it recorded none', async () => {
      mockGetCrawl.mockResolvedValueOnce({
        ...RUNNING,
        status: 'failed',
        error: 'No content could be extracted',
      });
      mockGetCrawl.mockResolvedValueOnce({ ...RUNNING, status: 'failed' });

      const withError = await poll();
      const withoutError = await poll();

      expect(withError).toEqual({ error: new Error('No content could be extracted') });
      expect(withoutError?.error?.message).toBe(`The crawl of ${CRAWL_URL} failed`);
    });

    it('throws when it is polled without a crawl', async () => {
      await expect(definition.poll(createPollContext(undefined))).rejects.toThrow(
        'The crawl step was polled before it started a crawl'
      );

      expect(mockGetCrawl).not.toHaveBeenCalled();
    });
  });

  describe('onCancel', () => {
    it('asks the crawl to stop as the user of the workflow', async () => {
      await definition.onCancel?.(createPollContext({ crawl_id: CRAWL_ID }));

      expect(mockCancelCrawl).toHaveBeenCalledWith(getExpectedDeps(), CRAWL_ID);
    });

    it('does nothing when the step was canceled before it started a crawl', async () => {
      await definition.onCancel?.(createPollContext(undefined));
      await definition.onCancel?.(createStartContext() as PollContext);

      expect(mockCancelCrawl).not.toHaveBeenCalled();
    });
  });
});

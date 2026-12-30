/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { omit } from 'lodash';
import type { KibanaRequest } from '@kbn/core/server';
import type { ScopedClusterClientMock } from '@kbn/core/server/mocks';
import {
  coreMock,
  elasticsearchServiceMock,
  httpServerMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import { isUnrecoverableError } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import {
  WEB_CRAWL_MAX_DEPTH_LIMIT,
  WEB_CRAWL_MAX_DOCUMENTS_LIMIT,
  WEB_CRAWL_MAX_PATH_RULES,
  WEB_CRAWL_MAX_PATH_RULE_LENGTH,
  WEB_CRAWL_MAX_SEED_URLS,
  WEB_CRAWL_FILE_EXTENSIONS,
  WEB_CRAWL_MAX_SITEMAP_URLS,
  WEB_CRAWL_MAX_URL_LENGTH,
} from '../../common/constants';
import type { CrawlStorage, StoredCrawl } from './crawl_storage';
import { createCrawlStorage } from './crawl_storage';
import type { CrawlOptions, CrawlProgress, CrawlResult } from './crawler';
import { crawlSite } from './crawler';
import type { WebCrawlTaskParams } from './task';
import {
  PROGRESS_INTERVAL_MS,
  WEB_CRAWL_TASK_TYPE,
  pathRulesSchema,
  registerWebCrawlTask,
  seedUrlsSchema,
  sitemapUrlsSchema,
  fileExtensionsSchema,
} from './task';

jest.mock('./crawler');
jest.mock('./crawl_storage');

const mockCrawlSite = jest.mocked(crawlSite);
const mockCreateCrawlStorage = jest.mocked(createCrawlStorage);

const NOW = Date.parse('2026-03-01T12:00:00.000Z');
const TASK_ID = 'task-1';
const PARAMS: WebCrawlTaskParams = {
  url: 'https://example.com/',
  indexName: 'web-crawl-example.com',
  inferenceId: '.jina-reader',
  maxDepth: 3,
  maxDocuments: 250,
  includePaths: ['/docs', '/blog'],
  excludePaths: ['/docs/internal'],
  seedUrls: ['https://example.com/blog', 'https://docs.example.org/'],
  sitemapUrls: ['https://example.com/sitemaps/docs.xml'],
  fileExtensions: ['pdf', 'docx'],
};

const STORED: StoredCrawl = {
  id: TASK_ID,
  url: PARAMS.url,
  index_name: PARAMS.indexName,
  inference_id: PARAMS.inferenceId,
  target_indices: [PARAMS.indexName],
  status: 'running',
  max_depth: PARAMS.maxDepth,
  max_documents: PARAMS.maxDocuments,
  started_at: '2026-03-01T11:59:00.000Z',
  updated_at: '2026-03-01T11:59:00.000Z',
  documents_count: 0,
  failed_count: 0,
  requested_count: 0,
  queued_count: 0,
  include_paths: [],
  exclude_paths: [],
  seed_urls: [],
  sitemap_urls: [],
  file_extensions: [],
  skipped_robots_count: 0,
  skipped_rules_count: 0,
  purged_count: 0,
};

const PROGRESS: CrawlProgress = {
  documentsCount: 5,
  failedCount: 2,
  requestedCount: 9,
  queuedCount: 30,
  skippedByRobotsCount: 3,
  skippedByRulesCount: 7,
};

const COMPLETED_RESULT: CrawlResult = {
  documentsCount: 12,
  failedCount: 1,
  skippedByRobotsCount: 4,
  skippedByRulesCount: 8,
  purgedCount: 6,
  aborted: false,
};

const toAbortedResult = (counts: Partial<CrawlResult> = {}): CrawlResult => ({
  documentsCount: 0,
  failedCount: 0,
  skippedByRobotsCount: 0,
  skippedByRulesCount: 0,
  purgedCount: 0,
  ...counts,
  aborted: true,
});

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
}

const createDeferred = <T>(): Deferred<T> => {
  let resolve: Deferred<T>['resolve'] = () => {};
  let reject: Deferred<T>['reject'] = () => {};
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
};

describe('list schemas shared by the task params and the HTTP routes', () => {
  const toItems = (count: number) => Array.from({ length: count }, (_, item) => `/p${item}`);

  it.each([
    ['pathRulesSchema', pathRulesSchema, WEB_CRAWL_MAX_PATH_RULES, WEB_CRAWL_MAX_PATH_RULE_LENGTH],
    ['seedUrlsSchema', seedUrlsSchema, WEB_CRAWL_MAX_SEED_URLS, WEB_CRAWL_MAX_URL_LENGTH],
    ['sitemapUrlsSchema', sitemapUrlsSchema, WEB_CRAWL_MAX_SITEMAP_URLS, WEB_CRAWL_MAX_URL_LENGTH],
    ['fileExtensionsSchema', fileExtensionsSchema, WEB_CRAWL_FILE_EXTENSIONS.length, 16],
  ] as const)(
    '%s defaults to an empty list and bounds its size and the length of its items',
    (_, listSchema, maxSize, maxLength) => {
      expect(listSchema.validate(undefined)).toEqual([]);
      expect(listSchema.validate(toItems(maxSize))).toHaveLength(maxSize);
      expect(() => listSchema.validate(toItems(maxSize + 1))).toThrow(/array size/);
      expect(listSchema.validate(['a'.repeat(maxLength)])).toHaveLength(1);
      expect(() => listSchema.validate(['a'.repeat(maxLength + 1)])).toThrow(/maximum length/);
      expect(() => listSchema.validate([''])).toThrow(/minimum length/);
      expect(() => listSchema.validate('/docs')).toThrow();
    }
  );
});

describe('registerWebCrawlTask', () => {
  let core: ReturnType<typeof coreMock.createSetup>;
  let coreStart: ReturnType<typeof coreMock.createStart>;
  let taskManager: ReturnType<typeof taskManagerMock.createSetup>;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  let scopedClusterClient: ScopedClusterClientMock;
  let storage: jest.Mocked<CrawlStorage>;
  let fakeRequest: KibanaRequest;
  let abortController: AbortController;
  let crawl: Deferred<CrawlResult>;

  const getDefinition = () =>
    taskManager.registerTaskDefinitions.mock.calls[0][0][WEB_CRAWL_TASK_TYPE];

  const createRunner = ({
    withFakeRequest = true,
    params = PARAMS,
  }: { withFakeRequest?: boolean; params?: WebCrawlTaskParams } = {}) =>
    getDefinition().createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: taskManagerMock.createTask({
          id: TASK_ID,
          taskType: WEB_CRAWL_TASK_TYPE,
          params,
          state: {},
        }),
        fakeRequest: withFakeRequest ? fakeRequest : undefined,
        signal: abortController.signal,
      })
    );

  const flush = () => jest.advanceTimersByTimeAsync(0);
  const tick = (intervals: number = 1) =>
    jest.advanceTimersByTimeAsync(intervals * PROGRESS_INTERVAL_MS);

  /** Starts a run and waits until the crawl is under way. */
  const startRun = async (params: WebCrawlTaskParams = PARAMS) => {
    const outcome = createRunner({ params })
      .run()
      .then(
        (value) => ({ value, error: undefined }),
        (error: Error) => ({ value: undefined, error })
      );
    await flush();
    expect(mockCrawlSite).toHaveBeenCalledTimes(1);
    return { outcome };
  };

  const getCrawlOptions = (): CrawlOptions => mockCrawlSite.mock.calls[0][0];

  const reportProgress = (progress: CrawlProgress) => getCrawlOptions().onProgress?.(progress);

  const getFinalWrite = () => {
    const finalWrites = storage.update.mock.calls.filter(([, patch]) => patch.status !== undefined);
    expect(finalWrites).toHaveLength(1);
    return finalWrites[0];
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(NOW);

    core = coreMock.createSetup();
    coreStart = coreMock.createStart();
    taskManager = taskManagerMock.createSetup();
    logger = loggingSystemMock.createLogger();
    scopedClusterClient = elasticsearchServiceMock.createScopedClusterClient();
    fakeRequest = httpServerMock.createKibanaRequest();
    abortController = new AbortController();
    crawl = createDeferred<CrawlResult>();
    storage = {
      create: jest.fn(),
      get: jest.fn().mockResolvedValue(STORED),
      update: jest.fn().mockResolvedValue(STORED),
      find: jest.fn(),
      findIndexNames: jest.fn(),
      delete: jest.fn(),
    };

    jest.mocked(coreStart.elasticsearch.client.asScoped).mockReturnValue(scopedClusterClient);
    core.getStartServices.mockResolvedValue([
      coreStart,
      { taskManager: taskManagerMock.createStart() },
      {},
    ]);
    mockCreateCrawlStorage.mockReturnValue(storage);
    mockCrawlSite.mockReturnValue(crawl.promise);

    registerWebCrawlTask({ core, taskManager, logger });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('task definition', () => {
    const validateParams = (params: object) => () => getDefinition().paramsSchema?.validate(params);

    it('registers a task that runs once, for at most an hour', () => {
      expect(Object.keys(taskManager.registerTaskDefinitions.mock.calls[0][0])).toEqual([
        'web_crawler:crawl',
      ]);
      expect(getDefinition()).toEqual(expect.objectContaining({ timeout: '1h', maxAttempts: 1 }));
    });

    it('accepts the crawl params', () => {
      expect(validateParams(PARAMS)()).toEqual(PARAMS);
    });

    it('rejects missing, unknown and out of bounds params', () => {
      expect(validateParams(omit(PARAMS, 'indexName'))).toThrow(/\[indexName\]/);
      expect(validateParams({ ...PARAMS, depth: 5 })).toThrow(/\[depth\]/);
      expect(validateParams({ ...PARAMS, url: 'a'.repeat(2049) })).toThrow(/maximum length/);
      expect(validateParams({ ...PARAMS, maxDepth: -1 })).toThrow(/\[maxDepth\]/);
      expect(validateParams({ ...PARAMS, maxDepth: WEB_CRAWL_MAX_DEPTH_LIMIT + 1 })).toThrow(
        /\[maxDepth\]/
      );
      expect(validateParams({ ...PARAMS, maxDepth: 2.5 })).toThrow(/must be an integer/);
      expect(validateParams({ ...PARAMS, maxDocuments: 0 })).toThrow(/\[maxDocuments\]/);
      expect(
        validateParams({ ...PARAMS, maxDocuments: WEB_CRAWL_MAX_DOCUMENTS_LIMIT + 1 })
      ).toThrow(/\[maxDocuments\]/);
      expect(validateParams({ ...PARAMS, maxDocuments: 10.5 })).toThrow(/must be an integer/);
      expect(validateParams({ ...PARAMS, includePaths: [''] })).toThrow(/\[includePaths/);
      expect(validateParams({ ...PARAMS, seedUrls: [''] })).toThrow(/\[seedUrls/);
    });
  });

  describe('task runner', () => {
    it('throws an unrecoverable error when the task has no API key to run with', async () => {
      const error = await createRunner({ withFakeRequest: false })
        .run()
        .then(
          () => undefined,
          (rejection: Error) => rejection
        );

      expect(error?.message).toMatch(/API key/);
      expect(error && isUnrecoverableError(error)).toBe(true);
      expect(mockCrawlSite).not.toHaveBeenCalled();
      expect(jest.getTimerCount()).toBe(0);
    });

    it('crawls as the user the task was scheduled for and records state as the system user', async () => {
      await startRun();

      expect(coreStart.elasticsearch.client.asScoped).toHaveBeenCalledWith(fakeRequest);
      expect(mockCreateCrawlStorage).toHaveBeenCalledWith(
        coreStart.elasticsearch.client.asInternalUser,
        logger
      );
      expect(getCrawlOptions()).toEqual({
        esClient: scopedClusterClient.asCurrentUser,
        logger,
        signal: expect.any(AbortSignal),
        url: PARAMS.url,
        additionalSeedUrls: PARAMS.seedUrls,
        sitemapUrls: PARAMS.sitemapUrls,
        indexName: PARAMS.indexName,
        inferenceId: PARAMS.inferenceId,
        crawlId: TASK_ID,
        maxDepth: PARAMS.maxDepth,
        maxDocuments: PARAMS.maxDocuments,
        pathRules: { includePaths: PARAMS.includePaths, excludePaths: PARAMS.excludePaths },
        fileExtensions: PARAMS.fileExtensions,
        onProgress: expect.any(Function),
      });
      expect(getCrawlOptions().signal.aborted).toBe(false);
    });

    describe('outcome', () => {
      it('records a completed crawl with its final counts', async () => {
        const { outcome } = await startRun();
        reportProgress(PROGRESS);
        crawl.resolve(COMPLETED_RESULT);

        expect(await outcome).toEqual({ value: { state: {} }, error: undefined });

        expect(storage.update.mock.calls).toEqual([
          [
            TASK_ID,
            {
              status: 'completed',
              documents_count: 12,
              failed_count: 1,
              requested_count: 9,
              queued_count: 0,
              skipped_robots_count: 4,
              skipped_rules_count: 8,
              purged_count: 6,
              updated_at: new Date(NOW).toISOString(),
              finished_at: new Date(NOW).toISOString(),
            },
            { refresh: true },
          ],
        ]);
        expect(logger.warn).not.toHaveBeenCalled();
      });

      it('records a failed crawl with the last reported counts, without failing the run', async () => {
        const { outcome } = await startRun();
        reportProgress(PROGRESS);
        crawl.reject(new Error('No content could be extracted'));

        expect(await outcome).toEqual({ value: { state: {} }, error: undefined });

        expect(getFinalWrite()).toEqual([
          TASK_ID,
          {
            status: 'failed',
            error: 'No content could be extracted',
            documents_count: 5,
            failed_count: 2,
            requested_count: 9,
            queued_count: 30,
            skipped_robots_count: 3,
            skipped_rules_count: 7,
            purged_count: 0,
            updated_at: new Date(NOW).toISOString(),
            finished_at: new Date(NOW).toISOString(),
          },
          { refresh: true },
        ]);
        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining('No content could be extracted')
        );
      });

      it('stops the crawl when Task Manager aborts the task and records it as failed', async () => {
        const { outcome } = await startRun();

        abortController.abort();
        expect(getCrawlOptions().signal.aborted).toBe(true);
        crawl.resolve(toAbortedResult({ documentsCount: 4 }));

        expect((await outcome).value).toEqual({ state: {} });
        expect(getFinalWrite()[1]).toEqual(
          expect.objectContaining({
            status: 'failed',
            documents_count: 4,
            purged_count: 0,
            error: 'The crawl was stopped before it finished',
          })
        );
      });

      it('starts the crawl already stopped when the task was aborted before it ran', async () => {
        abortController.abort();

        await startRun();

        expect(getCrawlOptions().signal.aborted).toBe(true);
      });

      it('fails the run when the outcome cannot be recorded', async () => {
        storage.update.mockRejectedValue(new Error('index is read-only'));
        const { outcome } = await startRun();
        crawl.resolve(COMPLETED_RESULT);

        expect((await outcome).error?.message).toBe('index is read-only');
      });

      it('stops recording progress and listening to the task signal once the crawl has ended', async () => {
        const { outcome } = await startRun();
        expect(jest.getTimerCount()).toBe(1);

        crawl.reject(new Error('boom'));
        await outcome;
        abortController.abort();

        expect(jest.getTimerCount()).toBe(0);
        expect(getCrawlOptions().signal.aborted).toBe(false);
      });
    });

    describe('progress', () => {
      it('writes the latest counts and a heartbeat on every interval', async () => {
        await startRun();
        reportProgress({ ...PROGRESS, documentsCount: 1 });
        reportProgress(PROGRESS);

        await jest.advanceTimersByTimeAsync(PROGRESS_INTERVAL_MS - 1);
        expect(storage.update).not.toHaveBeenCalled();

        await jest.advanceTimersByTimeAsync(1);
        expect(storage.update.mock.calls).toEqual([
          [
            TASK_ID,
            {
              documents_count: 5,
              failed_count: 2,
              requested_count: 9,
              queued_count: 30,
              skipped_robots_count: 3,
              skipped_rules_count: 7,
              updated_at: new Date(NOW + PROGRESS_INTERVAL_MS).toISOString(),
            },
            { signal: getCrawlOptions().signal },
          ],
        ]);
      });

      it('does not overlap writes, and records the outcome only after the write in flight', async () => {
        const slowWrite = createDeferred<StoredCrawl | undefined>();
        storage.update.mockReturnValueOnce(slowWrite.promise);
        const { outcome } = await startRun();

        await tick(3);
        crawl.resolve(COMPLETED_RESULT);
        await flush();
        expect(storage.update).toHaveBeenCalledTimes(1);

        slowWrite.resolve(STORED);
        await outcome;

        expect(storage.update).toHaveBeenCalledTimes(2);
        expect(getFinalWrite()[1].status).toBe('completed');
      });

      it('keeps crawling when a progress write fails or the crawl document is gone', async () => {
        storage.update
          .mockRejectedValueOnce(new Error('cluster is busy'))
          .mockResolvedValueOnce(undefined);
        const { outcome } = await startRun();

        await tick(2);
        expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('cluster is busy'));
        expect(getCrawlOptions().signal.aborted).toBe(false);

        crawl.resolve(COMPLETED_RESULT);
        expect((await outcome).value).toEqual({ state: {} });
        expect(getFinalWrite()[1].status).toBe('completed');
      });
    });

    describe('cancellation', () => {
      it('stops the crawl once a stop was requested and records it as canceled', async () => {
        const { outcome } = await startRun();
        reportProgress(PROGRESS);

        await tick();
        expect(getCrawlOptions().signal.aborted).toBe(false);

        storage.update.mockResolvedValueOnce({ ...STORED, cancel_requested: true });
        await tick();
        expect(getCrawlOptions().signal.aborted).toBe(true);
        crawl.resolve(
          toAbortedResult({
            documentsCount: 5,
            failedCount: 2,
            skippedByRobotsCount: 3,
            skippedByRulesCount: 9,
          })
        );

        expect((await outcome).value).toEqual({ state: {} });
        expect(getFinalWrite()).toEqual([
          TASK_ID,
          {
            status: 'canceled',
            documents_count: 5,
            failed_count: 2,
            requested_count: 9,
            queued_count: 0,
            skipped_robots_count: 3,
            skipped_rules_count: 9,
            purged_count: 0,
            updated_at: new Date(NOW + 2 * PROGRESS_INTERVAL_MS).toISOString(),
            finished_at: new Date(NOW + 2 * PROGRESS_INTERVAL_MS).toISOString(),
          },
          { refresh: true },
        ]);
      });

      it('starts the crawl already stopped when a stop was requested before the task ran', async () => {
        storage.get.mockResolvedValue({ ...STORED, cancel_requested: true });
        const { outcome } = await startRun();

        expect(storage.get).toHaveBeenCalledWith(TASK_ID);
        expect(getCrawlOptions().signal.aborted).toBe(true);
        crawl.resolve(toAbortedResult());

        expect((await outcome).value).toEqual({ state: {} });
        const [, patch] = getFinalWrite();
        expect(patch.status).toBe('canceled');
        expect(patch).not.toHaveProperty('error');
      });

      it('crawls when its state cannot be read before it starts', async () => {
        storage.get.mockRejectedValue(new Error('cluster is busy'));

        await startRun();

        expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('cluster is busy'));
        expect(getCrawlOptions().signal.aborted).toBe(false);
      });

      it('records a canceled crawl as canceled when stopping it made it throw', async () => {
        const { outcome } = await startRun();
        storage.update.mockResolvedValueOnce({ ...STORED, cancel_requested: true });

        await tick();
        crawl.reject(new Error('The operation was aborted'));
        await outcome;

        const [, patch] = getFinalWrite();
        expect(patch.status).toBe('canceled');
        expect(patch).not.toHaveProperty('error');
      });
    });
  });
});

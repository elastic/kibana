/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { ElasticsearchClientMock } from '@kbn/core/server/mocks';
import {
  elasticsearchServiceMock,
  httpServerMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { WEB_CRAWL_FILE_EXTENSIONS, WEB_CRAWLS_LIST_SIZE } from '../../common/constants';
import type { CrawlServiceDeps } from './crawl_service';
import {
  INTERRUPTED_AFTER_MS,
  NO_INFERENCE_ENDPOINT_MESSAGE,
  INTERRUPTED_ERROR,
  WebCrawlError,
  cancelCrawl,
  deleteCrawl,
  getCrawl,
  listCrawls,
  startCrawl,
  toWebCrawl,
} from './crawl_service';
import type { CrawlDocument, CrawlStorage, StoredCrawl } from './crawl_storage';
import { listDocumentExtractionEndpoints } from './document_extraction';
import { WEB_CRAWL_TASK_TYPE } from './task';

jest.mock('./document_extraction');

const mockListEndpoints = jest.mocked(listDocumentExtractionEndpoints);

const NOW = Date.parse('2026-03-01T12:00:00.000Z');
const NOW_ISO = new Date(NOW).toISOString();
const CRAWL_URL = 'https://example.com/';
const INDEX_NAME = 'web-crawl-example.com';
const OTHER_INDEX_NAME = 'web-crawl-other.org';
const INFERENCE_ID = '.jina-reader';
const CRAWL_ID = 'crawl-1';
const COMPETITOR_ID = 'competitor';
const NOT_FOUND = `No crawl found with ID ${CRAWL_ID}`;
const MISSING_WRITE = `Missing the write privilege on ${INDEX_NAME}`;
const INVALID_URL = 'Enter a valid http or https URL';
const ALREADY_RUNNING = `A crawl into ${INDEX_NAME} is already running`;
const INVALID_PATHS = 'Paths to include or exclude must start with a /';
const INVALID_URLS = 'Start URLs and sitemap URLs must be valid http or https URLs';
const LONG_HOST = Array.from({ length: 4 }, () => 'a'.repeat(62)).join('.');
const LONG_HOST_URL = `https://${LONG_HOST}/`;
const INVALID_INDEX_NAME =
  'Enter a valid Elasticsearch index name: lowercase, without spaces or special characters, and not starting with a dot, hyphen, underscore or plus';
const CUSTOM_INDEX_NAME = 'product-docs';
const CRAWL_FIELDS = {
  depth: { type: 'integer' as const },
  crawl_id: { type: 'keyword' as const },
  crawl_scope: { type: 'keyword' as const },
  last_crawled_at: { type: 'date' as const },
  url_host: { type: 'keyword' as const },
  url_path: { type: 'keyword' as const },
};
const OTHER_SITE_URL = 'https://docs.example.org/';

const msAgo = (ms: number): string => new Date(NOW - ms).toISOString();

const RUNNING: CrawlDocument = {
  url: CRAWL_URL,
  index_name: INDEX_NAME,
  inference_id: INFERENCE_ID,
  target_indices: [INDEX_NAME],
  status: 'running',
  max_depth: 2,
  max_documents: 500,
  started_at: msAgo(10 * 60_000),
  updated_at: msAgo(1_000),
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

const STALE: CrawlDocument = { ...RUNNING, updated_at: msAgo(INTERRUPTED_AFTER_MS) };

const COMPLETED: CrawlDocument = {
  ...RUNNING,
  status: 'completed',
  finished_at: msAgo(5 * 60_000),
  updated_at: msAgo(5 * 60_000),
  documents_count: 42,
  queued_count: 0,
};

const createEsError = (statusCode: number) =>
  Object.assign(new Error(`status ${statusCode}`), { statusCode });

const createFakeStorage = () => {
  const documents = new Map<string, CrawlDocument>();
  const toStored = (id: string): StoredCrawl | undefined => {
    const document = documents.get(id);
    return document ? { ...document, id } : undefined;
  };
  const storage: jest.Mocked<CrawlStorage> = {
    create: jest.fn(async (id, document) => {
      documents.set(id, { ...document });
    }),
    get: jest.fn(async (id) => toStored(id)),
    update: jest.fn(async (id, patch) => {
      const current = documents.get(id);
      if (!current) {
        return undefined;
      }
      documents.set(id, { ...current, ...patch });
      return toStored(id);
    }),
    find: jest.fn(async ({ indexNames, targetIndices, statuses, size }) =>
      [...documents.keys()]
        .flatMap((id) => toStored(id) ?? [])
        .filter((crawl) => !indexNames || indexNames.includes(crawl.index_name))
        .filter(
          (crawl) =>
            !targetIndices || crawl.target_indices.some((index) => targetIndices.includes(index))
        )
        .filter((crawl) => !statuses || statuses.includes(crawl.status))
        .sort((left, right) => right.started_at.localeCompare(left.started_at))
        .slice(0, size)
    ),
    findIndexNames: jest.fn(async (size) =>
      [
        ...new Set(
          [...documents.values()]
            .sort((left, right) => right.started_at.localeCompare(left.started_at))
            .map((crawl) => crawl.index_name)
        ),
      ].slice(0, size)
    ),
    delete: jest.fn(async (id) => documents.delete(id)),
  };
  return { storage, documents };
};

describe('toWebCrawl', () => {
  it('maps a stored crawl to the API shape', () => {
    expect(
      toWebCrawl({
        ...COMPLETED,
        id: CRAWL_ID,
        inference_id: 'custom-jina',
        error: 'boom',
        started_by: 'elastic',
        workflow_id: 'workflow-1',
        include_paths: ['/docs', '/blog'],
        exclude_paths: ['/docs/internal'],
        seed_urls: [OTHER_SITE_URL],
        sitemap_urls: ['https://example.com/sitemap.xml'],
        file_extensions: ['pdf', 'docx'],
        skipped_robots_count: 3,
        skipped_rules_count: 12,
        purged_count: 5,
      })
    ).toEqual({
      id: CRAWL_ID,
      indexName: INDEX_NAME,
      inferenceId: 'custom-jina',
      url: CRAWL_URL,
      status: 'completed',
      maxDepth: 2,
      maxDocuments: 500,
      includePaths: ['/docs', '/blog'],
      excludePaths: ['/docs/internal'],
      seedUrls: [OTHER_SITE_URL],
      sitemapUrls: ['https://example.com/sitemap.xml'],
      fileExtensions: ['pdf', 'docx'],
      documentsCount: 42,
      failedCount: 1,
      requestedCount: 9,
      queuedCount: 0,
      skippedByRobotsCount: 3,
      skippedByRulesCount: 12,
      purgedCount: 5,
      startedAt: COMPLETED.started_at,
      finishedAt: COMPLETED.finished_at,
      error: 'boom',
      isStopping: false,
      startedBy: 'elastic',
      workflowId: 'workflow-1',
    });
  });

  it('reports empty lists and zero counts for a crawl stored without them', () => {
    expect(toWebCrawl({ ...RUNNING, id: CRAWL_ID })).toEqual(
      expect.objectContaining({
        includePaths: [],
        excludePaths: [],
        seedUrls: [],
        sitemapUrls: [],
        fileExtensions: [],
        skippedByRobotsCount: 0,
        skippedByRulesCount: 0,
        purgedCount: 0,
      })
    );
  });

  it('reports only a running crawl as stopping once a stop was requested', () => {
    expect(toWebCrawl({ ...RUNNING, id: CRAWL_ID }).isStopping).toBe(false);
    expect(toWebCrawl({ ...RUNNING, id: CRAWL_ID, cancel_requested: true }).isStopping).toBe(true);
    expect(
      toWebCrawl({ ...RUNNING, id: CRAWL_ID, status: 'canceled', cancel_requested: true })
        .isStopping
    ).toBe(false);
  });
});

describe('crawl service', () => {
  let esClient: ElasticsearchClientMock;
  let storage: jest.Mocked<CrawlStorage>;
  let documents: Map<string, CrawlDocument>;
  let taskManager: ReturnType<typeof taskManagerMock.createStart>;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  let deps: CrawlServiceDeps;
  let request: KibanaRequest;
  let crawlIndices: Set<string>;
  let foreignIndices: Set<string>;
  let unreadable: Set<string>;
  let unwritable: Set<string>;

  type StartOverrides = Partial<Parameters<typeof startCrawl>[1]>;

  const expectWebCrawlError = async (
    promise: Promise<StoredCrawl | StoredCrawl[] | void>,
    statusCode: number,
    message: string
  ) => {
    const error = await promise.then(
      () => undefined,
      (rejection: Error) => rejection
    );
    expect(error).toBeInstanceOf(WebCrawlError);
    expect(error).toEqual(expect.objectContaining({ statusCode, message }));
  };

  const mockTaskMissing = () => {
    taskManager.get.mockRejectedValue(
      SavedObjectsErrorHelpers.createGenericNotFoundError('task', CRAWL_ID)
    );
  };

  const getPrivilegeChecks = () =>
    esClient.security.hasPrivileges.mock.calls.map(([params]) => params?.index);

  const getScheduledParams = (call = 0) => taskManager.schedule.mock.calls[call][0].params;

  const start = (overrides: StartOverrides = {}): ReturnType<typeof startCrawl> =>
    startCrawl(deps, {
      request,
      url: CRAWL_URL,
      inferenceId: INFERENCE_ID,
      maxDepth: 2,
      maxDocuments: 500,
      ...overrides,
    });

  /** Records a second crawl at the moment this one is recorded, as a concurrent request would. */
  const recordCompetitor = (competitor: Partial<CrawlDocument>) => {
    storage.create.mockImplementationOnce(async (id, document) => {
      documents.set(id, document);
      documents.set(COMPETITOR_ID, { ...document, ...competitor });
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(NOW);

    esClient = elasticsearchServiceMock.createElasticsearchClient();
    ({ storage, documents } = createFakeStorage());
    taskManager = taskManagerMock.createStart();
    logger = loggingSystemMock.createLogger();
    request = httpServerMock.createKibanaRequest();
    deps = { esClient, storage, taskManager, logger };
    crawlIndices = new Set();
    foreignIndices = new Set();
    unreadable = new Set();
    unwritable = new Set();

    mockListEndpoints.mockResolvedValue([
      { inferenceId: INFERENCE_ID, service: 'elastic' },
      { inferenceId: 'custom-jina', service: 'jinaai' },
    ]);
    taskManager.get.mockResolvedValue(taskManagerMock.createTask());
    taskManager.schedule.mockResolvedValue(taskManagerMock.createTask());
    esClient.indices.getMapping.mockImplementation(async (params) => {
      const index = String(params?.index);
      if (crawlIndices.has(index)) {
        return { [index]: { mappings: { properties: CRAWL_FIELDS } } };
      }
      if (foreignIndices.has(index)) {
        return { [index]: { mappings: {} } };
      }
      throw createEsError(404);
    });
    esClient.indices.create.mockImplementation(async (params) => {
      crawlIndices.add(params.index);
      return { acknowledged: true, shards_acknowledged: true, index: params.index };
    });
    esClient.security.hasPrivileges.mockImplementation(async (params) => {
      const [{ names, privileges }] = params?.index ?? [];
      const [privilege] = privileges;
      const denied = privilege === 'read' ? unreadable : unwritable;
      const indexNames = Array.isArray(names) ? names : [names];
      return {
        username: 'elastic',
        has_all_requested: indexNames.every((name) => !denied.has(name)),
        cluster: {},
        application: {},
        index: Object.fromEntries(
          indexNames.map((name) => [name, { [privilege]: !denied.has(name) }])
        ),
      };
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('startCrawl', () => {
    describe('validation', () => {
      it.each<[string, StartOverrides, string]>([
        ['a URL without a protocol', { url: 'example.com' }, INVALID_URL],
        ['a URL that is not http or https', { url: 'ftp://example.com/' }, INVALID_URL],
        ['an invalid start URL among valid ones', { seedUrls: [CRAWL_URL, 'nope'] }, INVALID_URLS],
        [
          'a sitemap URL that is not http or https',
          { sitemapUrls: ['file:///etc/sitemap.xml'] },
          INVALID_URLS,
        ],
        ['an index name with an uppercase letter', { indexName: 'Docs' }, INVALID_INDEX_NAME],
        ['an index name with a leading underscore', { indexName: '_docs' }, INVALID_INDEX_NAME],
        ['a hidden index', { indexName: '.kibana_web_crawls' }, INVALID_INDEX_NAME],
        ['an index pattern', { indexName: 'product-*' }, INVALID_INDEX_NAME],
        ['a remote index', { indexName: 'remote:product-docs' }, INVALID_INDEX_NAME],
        [
          'a URL whose host makes the derived index name too long, without an index name',
          { url: LONG_HOST_URL },
          `The index name derived from the URL, web-crawl-${LONG_HOST}, cannot be used. Give the crawl an index name`,
        ],
        [
          'an included path without a leading /',
          { includePaths: ['/docs', 'blog'] },
          INVALID_PATHS,
        ],
        ['an excluded path without a leading /', { excludePaths: ['blog'] }, INVALID_PATHS],
        [
          'a file extension the crawl cannot read',
          { fileExtensions: ['pdf', 'zip'] },
          `File extensions must be among ${WEB_CRAWL_FILE_EXTENSIONS.join(', ')}`,
        ],
      ])('rejects %s with a 400 before touching Elasticsearch', async (_, overrides, message) => {
        await expectWebCrawlError(start(overrides), 400, message);

        expect(mockListEndpoints).not.toHaveBeenCalled();
        expect(esClient.indices.getMapping).not.toHaveBeenCalled();
        expect(storage.create).not.toHaveBeenCalled();
        expect(taskManager.schedule).not.toHaveBeenCalled();
      });

      it('reports the URL first, then the other URLs, the index name, the paths and the endpoint', async () => {
        mockListEndpoints.mockResolvedValue([]);
        const invalid: StartOverrides = {
          url: 'not a url',
          sitemapUrls: ['nope'],
          indexName: 'Not Valid',
          includePaths: ['docs'],
        };

        await expectWebCrawlError(start(invalid), 400, INVALID_URL);
        await expectWebCrawlError(start({ ...invalid, url: CRAWL_URL }), 400, INVALID_URLS);
        await expectWebCrawlError(
          start({ includePaths: ['docs'], indexName: 'Not Valid' }),
          400,
          INVALID_INDEX_NAME
        );
        await expectWebCrawlError(start({ includePaths: ['docs'] }), 400, INVALID_PATHS);
        await expectWebCrawlError(start(), 400, NO_INFERENCE_ENDPOINT_MESSAGE);

        expect(esClient.indices.getMapping).not.toHaveBeenCalled();
        expect(storage.create).not.toHaveBeenCalled();
      });

      it('accepts URLs from the user that a discovered link would be too deep for', async () => {
        const deepUrl = `${CRAWL_URL}${Array.from({ length: 17 }, (_, i) => `s${i}`).join('/')}`;

        const crawl = await start({ url: deepUrl, seedUrls: [`${deepUrl}/more`] });

        expect(crawl.url).toBe(deepUrl);
        expect(crawl.seed_urls).toEqual([`${deepUrl}/more`]);
      });
    });

    describe('when the index does not exist', () => {
      it('creates the index as the user, then records the crawl, then schedules its task', async () => {
        const crawl = await start({ maxDepth: 3, maxDocuments: 50 });

        expect(esClient.indices.getMapping).toHaveBeenCalledWith({ index: INDEX_NAME });
        expect(esClient.indices.create).toHaveBeenCalledTimes(1);
        const [{ index, mappings }] = esClient.indices.create.mock.calls[0];
        expect(index).toBe(INDEX_NAME);
        expect(Object.keys(mappings?.properties ?? {})).toEqual(
          expect.arrayContaining(['url', 'body_semantic', 'crawl_scope'])
        );
        expect(esClient.security.hasPrivileges).not.toHaveBeenCalled();

        const expectedDocument: CrawlDocument = {
          url: CRAWL_URL,
          index_name: INDEX_NAME,
          target_indices: [INDEX_NAME],
          inference_id: INFERENCE_ID,
          status: 'running',
          max_depth: 3,
          max_documents: 50,
          started_at: NOW_ISO,
          updated_at: NOW_ISO,
          documents_count: 0,
          failed_count: 0,
          requested_count: 0,
          queued_count: 0,
          skipped_robots_count: 0,
          skipped_rules_count: 0,
          purged_count: 0,
          include_paths: [],
          exclude_paths: [],
          seed_urls: [],
          sitemap_urls: [],
          file_extensions: [],
          started_by: undefined,
          workflow_id: undefined,
        };
        expect(storage.create).toHaveBeenCalledWith(crawl.id, expectedDocument);
        expect(crawl).toEqual({ ...expectedDocument, id: expect.any(String) });

        expect(taskManager.schedule).toHaveBeenCalledTimes(1);
        expect(taskManager.schedule).toHaveBeenCalledWith(
          {
            id: crawl.id,
            taskType: WEB_CRAWL_TASK_TYPE,
            params: {
              url: CRAWL_URL,
              indexName: INDEX_NAME,
              inferenceId: INFERENCE_ID,
              maxDepth: 3,
              maxDocuments: 50,
              includePaths: [],
              excludePaths: [],
              seedUrls: [],
              sitemapUrls: [],
              fileExtensions: [],
            },
            state: {},
          },
          { request }
        );
        const [createIndexOrder] = esClient.indices.create.mock.invocationCallOrder;
        const [recordOrder] = storage.create.mock.invocationCallOrder;
        const [scheduleOrder] = taskManager.schedule.mock.invocationCallOrder;
        expect(createIndexOrder).toBeLessThan(recordOrder);
        expect(recordOrder).toBeLessThan(scheduleOrder);
      });

      it('crawls with the inference endpoint it is given, and records it', async () => {
        const crawl = await start({ inferenceId: 'custom-jina' });

        expect(documents.get(crawl.id)).toEqual(
          expect.objectContaining({ inference_id: 'custom-jina' })
        );
        expect(getScheduledParams()).toEqual(
          expect.objectContaining({ inferenceId: 'custom-jina' })
        );
      });

      it('refuses an inference endpoint that cannot read web pages, naming the ones that can', async () => {
        await expectWebCrawlError(
          start({ inferenceId: '.elser-2' }),
          400,
          `.elser-2 is not a document_extraction inference endpoint. Choose one of ${INFERENCE_ID}, custom-jina`
        );

        expect(storage.create).not.toHaveBeenCalled();
        expect(taskManager.schedule).not.toHaveBeenCalled();
      });

      it('normalizes the URLs and the paths, drops duplicates, and records and schedules the result', async () => {
        const crawl = await start({
          url: 'https://user:secret@www.Example.com/docs#intro',
          seedUrls: [
            'https://www.example.com/docs',
            'HTTP://Docs.Example.ORG',
            'https://example.com/blog',
            'https://example.com/blog#latest',
          ],
          sitemapUrls: ['https://Example.com/b.xml#top', 'https://example.com/b.xml'],
          includePaths: [' /docs ', '/docs', '', '/blog'],
          excludePaths: ['/docs/internal\n'],
          fileExtensions: ['PDF', ' .docx', 'pdf'],
          startedBy: 'elastic',
          workflowId: 'workflow-1',
        });

        const normalized = {
          url: 'https://www.example.com/docs',
          seedUrls: ['http://docs.example.org/', 'https://example.com/blog'],
          sitemapUrls: ['https://example.com/b.xml'],
          includePaths: ['/docs', '/blog'],
          excludePaths: ['/docs/internal'],
          fileExtensions: ['pdf', 'docx'],
        };
        expect(documents.get(crawl.id)).toEqual(
          expect.objectContaining({
            url: normalized.url,
            index_name: INDEX_NAME,
            seed_urls: normalized.seedUrls,
            sitemap_urls: normalized.sitemapUrls,
            include_paths: normalized.includePaths,
            exclude_paths: normalized.excludePaths,
            file_extensions: normalized.fileExtensions,
            started_by: 'elastic',
            workflow_id: 'workflow-1',
          })
        );
        expect(getScheduledParams()).toEqual(expect.objectContaining(normalized));
      });

      it('does not record or schedule a crawl when the index cannot be read or created', async () => {
        const createError = createEsError(403);
        esClient.indices.create.mockRejectedValueOnce(createError);
        await expect(start()).rejects.toBe(createError);

        const readError = createEsError(403);
        esClient.indices.getMapping.mockRejectedValueOnce(readError);
        await expect(start()).rejects.toBe(readError);

        expect(storage.create).not.toHaveBeenCalled();
        expect(taskManager.schedule).not.toHaveBeenCalled();
      });

      it('does not schedule a crawl that could not be recorded', async () => {
        const error = createEsError(503);
        storage.create.mockRejectedValue(error);

        await expect(start()).rejects.toBe(error);

        expect(taskManager.schedule).not.toHaveBeenCalled();
      });
    });

    describe('when an index name is given', () => {
      it('crawls a site whose host makes the derived index name too long', async () => {
        const crawl = await start({ url: LONG_HOST_URL, indexName: CUSTOM_INDEX_NAME });

        expect(crawl.index_name).toBe(CUSTOM_INDEX_NAME);
      });

      it('crawls into that index and never touches the one named after the host', async () => {
        crawlIndices.add(INDEX_NAME);
        crawlIndices.add(CUSTOM_INDEX_NAME);
        unwritable.add(INDEX_NAME);

        const crawl = await start({ indexName: CUSTOM_INDEX_NAME });

        expect(crawl.index_name).toBe(CUSTOM_INDEX_NAME);
        expect(getScheduledParams()).toEqual(
          expect.objectContaining({ url: CRAWL_URL, indexName: CUSTOM_INDEX_NAME })
        );
        expect(esClient.indices.getMapping.mock.calls).toEqual([[{ index: CUSTOM_INDEX_NAME }]]);
        expect(getPrivilegeChecks()).toEqual([
          [{ names: [CUSTOM_INDEX_NAME], privileges: ['write'] }],
        ]);
        expect(storage.find.mock.calls.map(([{ targetIndices }]) => targetIndices)).toEqual([
          [CUSTOM_INDEX_NAME],
          [CUSTOM_INDEX_NAME],
        ]);
      });
    });

    describe('when the index exists', () => {
      beforeEach(() => {
        crawlIndices.add(INDEX_NAME);
      });

      describe('and no crawl created it', () => {
        beforeEach(() => {
          crawlIndices.clear();
          foreignIndices.add(INDEX_NAME);
        });

        it('adds the fields a crawl relies on, and crawls into it', async () => {
          const crawl = await start();

          expect(esClient.indices.create).not.toHaveBeenCalled();
          expect(esClient.indices.putMapping).toHaveBeenCalledWith({
            index: INDEX_NAME,
            properties: CRAWL_FIELDS,
          });
          expect(documents.get(crawl.id)?.status).toBe('running');
          expect(taskManager.schedule).toHaveBeenCalledTimes(1);
        });

        it('rejects with a 409 when it maps one of those fields as another type', async () => {
          esClient.indices.getMapping.mockResolvedValue({
            [INDEX_NAME]: { mappings: { properties: { url_path: { type: 'text' } } } },
          });

          await expectWebCrawlError(
            start(),
            409,
            `Index ${INDEX_NAME} maps url_path as text, and a crawl needs it to be keyword`
          );

          expect(storage.create).not.toHaveBeenCalled();
          expect(taskManager.schedule).not.toHaveBeenCalled();
        });

        it('rejects with a 403 when the user may not change its mappings', async () => {
          esClient.indices.putMapping.mockRejectedValue(createEsError(403));

          await expectWebCrawlError(
            start(),
            403,
            `Missing the manage privilege on ${INDEX_NAME}, needed to add the fields a crawl relies on`
          );

          expect(storage.create).not.toHaveBeenCalled();
          expect(taskManager.schedule).not.toHaveBeenCalled();
        });
      });

      it('crawls into it again when the user can write to it', async () => {
        documents.set(CRAWL_ID, COMPLETED);

        const crawl = await start();

        expect(getPrivilegeChecks()).toEqual([[{ names: [INDEX_NAME], privileges: ['write'] }]]);
        expect(esClient.indices.create).not.toHaveBeenCalled();
        expect(crawl.id).not.toBe(CRAWL_ID);
        expect(documents.get(crawl.id)?.status).toBe('running');
        expect(documents.get(CRAWL_ID)).toEqual(COMPLETED);
        expect(taskManager.schedule).toHaveBeenCalledTimes(1);
        expect(logger.debug).not.toHaveBeenCalled();
      });

      it('rejects with a 403 when the user cannot write to it, before anything else', async () => {
        documents.set(CRAWL_ID, STALE);
        unwritable.add(INDEX_NAME);
        mockTaskMissing();

        await expectWebCrawlError(start(), 403, MISSING_WRITE);

        expect(getPrivilegeChecks()).toEqual([[{ names: [INDEX_NAME], privileges: ['write'] }]]);
        expect(taskManager.get).not.toHaveBeenCalled();
        expect(documents.get(CRAWL_ID)).toEqual(STALE);
        expect(storage.create).not.toHaveBeenCalled();
        expect(taskManager.schedule).not.toHaveBeenCalled();
      });
    });

    describe('one crawl at a time per index', () => {
      beforeEach(() => {
        crawlIndices.add(INDEX_NAME);
      });

      it('rejects with a 409 while a crawl into the index is running', async () => {
        documents.set(CRAWL_ID, STALE);

        await expectWebCrawlError(start(), 409, ALREADY_RUNNING);

        expect(storage.find).toHaveBeenCalledWith({
          targetIndices: [INDEX_NAME],
          statuses: ['running'],
          size: 10,
        });
        expect(taskManager.get).toHaveBeenCalledWith(CRAWL_ID);
        expect(documents.get(CRAWL_ID)).toEqual(STALE);
        expect(storage.create).not.toHaveBeenCalled();
        expect(taskManager.schedule).not.toHaveBeenCalled();
      });

      it('settles a silent crawl whose task is gone as failed and starts a new one', async () => {
        documents.set(CRAWL_ID, STALE);
        mockTaskMissing();

        const crawl = await start();

        expect(documents.get(CRAWL_ID)).toEqual({
          ...STALE,
          status: 'failed',
          finished_at: NOW_ISO,
          updated_at: NOW_ISO,
          error: INTERRUPTED_ERROR,
        });
        expect(crawl.id).not.toBe(CRAWL_ID);
        expect(documents.get(crawl.id)?.status).toBe('running');
        expect(taskManager.schedule.mock.calls.map(([{ id }]) => id)).toEqual([crawl.id]);
      });

      it('applies to an index crawled through an alias, and to an alias of a crawled index', async () => {
        const ALIAS = 'docs-alias';
        crawlIndices.add(INDEX_NAME);
        esClient.indices.getMapping.mockImplementation(async () => ({
          [INDEX_NAME]: { mappings: { properties: CRAWL_FIELDS } },
        }));

        const first = await start({ indexName: ALIAS });
        expect(documents.get(first.id)?.target_indices).toEqual([ALIAS, INDEX_NAME]);
        await expectWebCrawlError(start(), 409, ALREADY_RUNNING);

        documents.clear();
        await start();
        await expectWebCrawlError(
          start({ indexName: ALIAS }),
          409,
          `A crawl into ${ALIAS} is already running`
        );
      });

      it('applies to an alias that was moved to another index while a crawl through it runs', async () => {
        const ALIAS = 'docs-alias';
        let indexBehindAlias = INDEX_NAME;
        esClient.indices.getMapping.mockImplementation(async () => ({
          [indexBehindAlias]: { mappings: { properties: CRAWL_FIELDS } },
        }));
        await start({ indexName: ALIAS });
        indexBehindAlias = OTHER_INDEX_NAME;

        await expectWebCrawlError(
          start({ indexName: ALIAS }),
          409,
          `A crawl into ${ALIAS} is already running`
        );
      });

      it('applies to the index, not to the site', async () => {
        const first = await start({ indexName: CUSTOM_INDEX_NAME });

        await expectWebCrawlError(
          start({ indexName: CUSTOM_INDEX_NAME, url: OTHER_SITE_URL }),
          409,
          `A crawl into ${CUSTOM_INDEX_NAME} is already running`
        );
        expect([...documents.keys()]).toEqual([first.id]);
        expect(taskManager.schedule).toHaveBeenCalledTimes(1);

        const intoOtherIndex = await start();
        expect(intoOtherIndex.index_name).toBe(INDEX_NAME);
        expect(taskManager.schedule).toHaveBeenCalledTimes(2);

        documents.set(first.id, { ...first, status: 'canceled' });
        await expect(start({ indexName: CUSTOM_INDEX_NAME, url: OTHER_SITE_URL })).resolves.toEqual(
          expect.objectContaining({ url: OTHER_SITE_URL, index_name: CUSTOM_INDEX_NAME })
        );
        expect(storage.delete).not.toHaveBeenCalled();
      });

      it('gives way to a crawl into the same index that was recorded at the same time', async () => {
        recordCompetitor({ url: OTHER_SITE_URL, started_at: new Date(NOW + 1).toISOString() });

        await expectWebCrawlError(start(), 409, ALREADY_RUNNING);

        const [ownId] = storage.create.mock.calls[0];
        expect(storage.delete).toHaveBeenCalledWith(ownId);
        expect([...documents.keys()]).toEqual([COMPETITOR_ID]);
        expect(taskManager.schedule).not.toHaveBeenCalled();
      });

      it('does not give way to a crawl into another index that was recorded at the same time', async () => {
        recordCompetitor({ index_name: OTHER_INDEX_NAME, target_indices: [OTHER_INDEX_NAME] });

        await expect(start()).resolves.toEqual(expect.objectContaining({ status: 'running' }));

        expect(storage.delete).not.toHaveBeenCalled();
      });
    });

    describe('when the task cannot be scheduled', () => {
      const schedulingError = new Error('task manager unavailable');

      beforeEach(() => {
        taskManager.schedule.mockRejectedValueOnce(schedulingError);
      });

      it('marks the crawl as failed, rethrows the error and lets the site be crawled again', async () => {
        await expect(start()).rejects.toBe(schedulingError);

        const [crawlId] = storage.create.mock.calls[0];
        expect(storage.update).toHaveBeenCalledWith(
          crawlId,
          {
            status: 'failed',
            finished_at: NOW_ISO,
            updated_at: NOW_ISO,
            error: 'The crawl could not be scheduled',
          },
          { refresh: true }
        );
        expect(documents.get(crawlId)?.status).toBe('failed');
        expect(logger.warn).not.toHaveBeenCalled();

        await expect(start()).resolves.toEqual(expect.objectContaining({ status: 'running' }));
      });

      it('rethrows the scheduling error when the failure cannot be recorded either', async () => {
        storage.update.mockRejectedValue(createEsError(503));

        await expect(start()).rejects.toBe(schedulingError);

        expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('status 503'));
      });
    });
  });

  describe('getCrawl', () => {
    it('rejects with a 404 when the crawl does not exist', async () => {
      await expectWebCrawlError(getCrawl(deps, CRAWL_ID), 404, NOT_FOUND);

      expect(esClient.security.hasPrivileges).not.toHaveBeenCalled();
    });

    it('reports a crawl into an index the user cannot read as missing, without settling it', async () => {
      documents.set(CRAWL_ID, STALE);
      unreadable.add(INDEX_NAME);
      mockTaskMissing();

      await expectWebCrawlError(getCrawl(deps, CRAWL_ID), 404, NOT_FOUND);

      expect(getPrivilegeChecks()).toEqual([[{ names: [INDEX_NAME], privileges: ['read'] }]]);
      expect(taskManager.get).not.toHaveBeenCalled();
      expect(storage.update).not.toHaveBeenCalled();
    });

    it('returns a finished crawl to a user who can only read the index, without looking for its task', async () => {
      documents.set(CRAWL_ID, COMPLETED);
      unwritable.add(INDEX_NAME);

      await expect(getCrawl(deps, CRAWL_ID)).resolves.toEqual({ ...COMPLETED, id: CRAWL_ID });

      expect(getPrivilegeChecks()).toEqual([[{ names: [INDEX_NAME], privileges: ['read'] }]]);
      expect(taskManager.get).not.toHaveBeenCalled();
    });

    describe('a running crawl whose task is gone', () => {
      beforeEach(() => {
        mockTaskMissing();
      });

      it('is left alone until it has been silent for the grace period', async () => {
        documents.set(CRAWL_ID, { ...STALE, updated_at: msAgo(INTERRUPTED_AFTER_MS - 1) });

        await expect(getCrawl(deps, CRAWL_ID)).resolves.toEqual(
          expect.objectContaining({ status: 'running' })
        );
        expect(taskManager.get).not.toHaveBeenCalled();
        expect(storage.update).not.toHaveBeenCalled();

        jest.advanceTimersByTime(1);

        await expect(getCrawl(deps, CRAWL_ID)).resolves.toEqual(
          expect.objectContaining({ status: 'failed', error: INTERRUPTED_ERROR })
        );
      });

      it('is recorded as failed', async () => {
        documents.set(CRAWL_ID, STALE);

        const crawl = await getCrawl(deps, CRAWL_ID);

        const outcome = {
          status: 'failed',
          finished_at: NOW_ISO,
          updated_at: NOW_ISO,
          error: INTERRUPTED_ERROR,
        };
        expect(storage.update).toHaveBeenCalledTimes(1);
        expect(storage.update).toHaveBeenCalledWith(CRAWL_ID, outcome, { refresh: true });
        expect(crawl).toEqual({ ...STALE, id: CRAWL_ID, ...outcome });
      });

      it('is recorded as canceled when a stop was requested, even after it was first read', async () => {
        documents.set(CRAWL_ID, STALE);
        storage.get.mockResolvedValueOnce({ ...STALE, id: CRAWL_ID });
        storage.get.mockResolvedValueOnce({ ...STALE, id: CRAWL_ID, cancel_requested: true });

        const crawl = await getCrawl(deps, CRAWL_ID);

        expect(storage.update).toHaveBeenCalledWith(
          CRAWL_ID,
          { status: 'canceled', finished_at: NOW_ISO, updated_at: NOW_ISO },
          { refresh: true }
        );
        expect(crawl.status).toBe('canceled');
        expect(crawl.error).toBeUndefined();
      });

      it('keeps the outcome the task recorded just before it was removed', async () => {
        storage.get.mockResolvedValueOnce({ ...STALE, id: CRAWL_ID });
        storage.get.mockResolvedValueOnce({ ...COMPLETED, id: CRAWL_ID });

        await expect(getCrawl(deps, CRAWL_ID)).resolves.toEqual({ ...COMPLETED, id: CRAWL_ID });

        expect(storage.update).not.toHaveBeenCalled();
      });

      it('is reported as missing when it was deleted while its task was looked up', async () => {
        documents.set(CRAWL_ID, STALE);
        taskManager.get.mockImplementation(async () => {
          documents.delete(CRAWL_ID);
          throw SavedObjectsErrorHelpers.createGenericNotFoundError('task', CRAWL_ID);
        });

        await expectWebCrawlError(getCrawl(deps, CRAWL_ID), 404, NOT_FOUND);

        expect(storage.update).not.toHaveBeenCalled();
      });
    });

    it('leaves a silent crawl alone while its task still exists', async () => {
      documents.set(CRAWL_ID, STALE);

      await expect(getCrawl(deps, CRAWL_ID)).resolves.toEqual({ ...STALE, id: CRAWL_ID });

      expect(taskManager.get).toHaveBeenCalledWith(CRAWL_ID);
      expect(storage.update).not.toHaveBeenCalled();
    });

    it('propagates a failure to read the task instead of settling the crawl', async () => {
      documents.set(CRAWL_ID, STALE);
      taskManager.get.mockRejectedValue(new Error('task manager unavailable'));

      await expect(getCrawl(deps, CRAWL_ID)).rejects.toThrow('task manager unavailable');

      expect(storage.update).not.toHaveBeenCalled();
    });
  });

  describe('listCrawls', () => {
    it('lists the most recent crawls', async () => {
      documents.set('older', { ...COMPLETED, started_at: msAgo(60 * 60_000) });
      documents.set('newer', RUNNING);

      await expect(listCrawls(deps)).resolves.toEqual([
        { ...RUNNING, id: 'newer' },
        { ...COMPLETED, started_at: msAgo(60 * 60_000), id: 'older' },
      ]);

      expect(storage.find).toHaveBeenCalledWith({
        indexNames: [INDEX_NAME],
        size: WEB_CRAWLS_LIST_SIZE,
      });
    });

    it('lists the crawls a user can read when newer crawls of others fill the list', async () => {
      for (let count = 0; count < WEB_CRAWLS_LIST_SIZE; count++) {
        documents.set(`hidden-${count}`, {
          ...COMPLETED,
          started_at: msAgo(count),
          index_name: OTHER_INDEX_NAME,
        });
      }
      documents.set('mine', { ...COMPLETED, started_at: msAgo(60 * 60_000) });
      unreadable.add(OTHER_INDEX_NAME);

      const crawls = await listCrawls(deps);

      expect(crawls.map(({ id }) => id)).toEqual(['mine']);
    });

    it('searches for no crawls when the user can read none of the indices', async () => {
      documents.set('hidden', { ...COMPLETED, index_name: OTHER_INDEX_NAME });
      unreadable.add(OTHER_INDEX_NAME);

      await expect(listCrawls(deps)).resolves.toEqual([]);

      expect(storage.find).not.toHaveBeenCalled();
    });

    it('leaves out crawls into indices the user cannot read, with a single privilege check', async () => {
      documents.set('a', { ...COMPLETED, started_at: msAgo(4_000) });
      documents.set('b', { ...COMPLETED, started_at: msAgo(3_000), index_name: OTHER_INDEX_NAME });
      documents.set('c', { ...COMPLETED, started_at: msAgo(2_000) });
      documents.set('d', { ...RUNNING, started_at: msAgo(1_000), index_name: OTHER_INDEX_NAME });
      unreadable.add(OTHER_INDEX_NAME);

      const crawls = await listCrawls(deps);

      expect(crawls.map(({ id }) => id)).toEqual(['c', 'a']);
      expect(getPrivilegeChecks()).toEqual([
        [{ names: [OTHER_INDEX_NAME, INDEX_NAME], privileges: ['read'] }],
      ]);
    });

    it('settles interrupted crawls, but only the ones the user can read', async () => {
      documents.set('readable', STALE);
      documents.set('hidden', { ...STALE, index_name: OTHER_INDEX_NAME });
      unreadable.add(OTHER_INDEX_NAME);
      mockTaskMissing();

      const crawls = await listCrawls(deps);

      expect(crawls).toEqual([
        expect.objectContaining({ id: 'readable', status: 'failed', error: INTERRUPTED_ERROR }),
      ]);
      expect(taskManager.get.mock.calls).toEqual([['readable']]);
      expect(documents.get('hidden')?.status).toBe('running');
    });
  });

  describe('cancelCrawl', () => {
    it('asks a running crawl to stop and returns it as stored', async () => {
      documents.set(CRAWL_ID, RUNNING);

      const crawl = await cancelCrawl(deps, CRAWL_ID);

      expect(storage.update).toHaveBeenCalledTimes(1);
      expect(storage.update).toHaveBeenCalledWith(
        CRAWL_ID,
        { cancel_requested: true },
        { refresh: true }
      );
      expect(crawl).toEqual({ ...RUNNING, id: CRAWL_ID, cancel_requested: true });
      expect(getPrivilegeChecks()).toEqual([
        [{ names: [INDEX_NAME], privileges: ['read'] }],
        [{ names: [INDEX_NAME], privileges: ['write'] }],
      ]);
    });

    it('does nothing to a crawl that has ended', async () => {
      documents.set(CRAWL_ID, COMPLETED);

      await expect(cancelCrawl(deps, CRAWL_ID)).resolves.toEqual({ ...COMPLETED, id: CRAWL_ID });

      expect(storage.update).not.toHaveBeenCalled();
    });

    it('settles an interrupted crawl instead of asking it to stop', async () => {
      documents.set(CRAWL_ID, STALE);
      mockTaskMissing();

      await expect(cancelCrawl(deps, CRAWL_ID)).resolves.toEqual(
        expect.objectContaining({ status: 'failed', error: INTERRUPTED_ERROR })
      );

      expect(documents.get(CRAWL_ID)?.cancel_requested).toBeUndefined();
    });

    it('rejects with a 404 when the crawl does not exist or the user cannot read its index', async () => {
      await expectWebCrawlError(cancelCrawl(deps, CRAWL_ID), 404, NOT_FOUND);

      documents.set(CRAWL_ID, RUNNING);
      unreadable.add(INDEX_NAME);
      await expectWebCrawlError(cancelCrawl(deps, CRAWL_ID), 404, NOT_FOUND);

      expect(storage.update).not.toHaveBeenCalled();
    });

    it.each([
      ['running', RUNNING],
      ['completed', COMPLETED],
    ])(
      'rejects with a 403 when the user cannot write to the index of a %s crawl',
      async (_, document) => {
        documents.set(CRAWL_ID, document);
        unwritable.add(INDEX_NAME);

        await expectWebCrawlError(cancelCrawl(deps, CRAWL_ID), 403, MISSING_WRITE);

        expect(storage.update).not.toHaveBeenCalled();
      }
    );

    it('rejects with a 404 when the crawl is deleted before the stop is recorded', async () => {
      documents.set(CRAWL_ID, RUNNING);
      storage.update.mockResolvedValue(undefined);

      await expectWebCrawlError(cancelCrawl(deps, CRAWL_ID), 404, NOT_FOUND);
    });
  });

  describe('deleteCrawl', () => {
    it('removes a crawl that has ended from the history and leaves its index alone', async () => {
      documents.set(CRAWL_ID, COMPLETED);

      await expect(deleteCrawl(deps, CRAWL_ID)).resolves.toBeUndefined();

      expect(documents.has(CRAWL_ID)).toBe(false);
      expect(esClient.indices.delete).not.toHaveBeenCalled();
      expect(getPrivilegeChecks()).toEqual([
        [{ names: [INDEX_NAME], privileges: ['read'] }],
        [{ names: [INDEX_NAME], privileges: ['write'] }],
      ]);
    });

    it('rejects with a 409 while the crawl is running or stopping', async () => {
      documents.set(CRAWL_ID, { ...RUNNING, cancel_requested: true });

      await expectWebCrawlError(
        deleteCrawl(deps, CRAWL_ID),
        409,
        'Stop the crawl before deleting it'
      );

      expect(storage.delete).not.toHaveBeenCalled();
    });

    it('rejects with a 404 when the crawl does not exist or the user cannot read its index', async () => {
      await expectWebCrawlError(deleteCrawl(deps, CRAWL_ID), 404, NOT_FOUND);

      documents.set(CRAWL_ID, COMPLETED);
      unreadable.add(INDEX_NAME);
      await expectWebCrawlError(deleteCrawl(deps, CRAWL_ID), 404, NOT_FOUND);

      expect(storage.delete).not.toHaveBeenCalled();
    });

    it('rejects with a 403 when the user cannot write to the index', async () => {
      documents.set(CRAWL_ID, COMPLETED);
      unwritable.add(INDEX_NAME);

      await expectWebCrawlError(deleteCrawl(deps, CRAWL_ID), 403, MISSING_WRITE);

      expect(storage.delete).not.toHaveBeenCalled();
    });
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import type { ElasticsearchClient, KibanaRequest, Logger } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import { WEB_CRAWL_FILE_EXTENSIONS, WEB_CRAWLS_LIST_SIZE } from '../../common/constants';
import { getCrawlIndexName, isValidCrawlIndexName } from '../../common/crawl_index_name';
import type { WebCrawl } from '../../common/types';
import {
  IncompatibleCrawlIndexError,
  addCrawlFields,
  createCrawlIndex,
  getIndexPrivileges,
  readCrawlIndexMappings,
} from './crawl_index';
import type { CrawlDocument, CrawlStorage, StoredCrawl } from './crawl_storage';
import { listDocumentExtractionEndpoints } from './document_extraction';
import { normalizeFileExtensions, normalizeUrl } from './links';
import { normalizePathPrefixes } from './path_rules';
import type { WebCrawlTaskParams } from './task';
import { WEB_CRAWL_TASK_TYPE } from './task';

export const NO_INFERENCE_ENDPOINT_MESSAGE =
  'No inference endpoint that can read web pages is available. Add a document_extraction inference endpoint, or connect the Elastic Inference Service, and try again';
export const INTERRUPTED_ERROR = 'The crawl was interrupted before it finished';
/**
 * A running crawl updates its document every few seconds. If it's been quiet this long and has no
 * task, it was interrupted, for example by a Kibana restart.
 */
export const INTERRUPTED_AFTER_MS = 60_000;
const MAX_LISTED_INDICES = 1000;

export class WebCrawlError extends Error {
  constructor(
    message: string,
    public readonly statusCode: 400 | 403 | 404 | 409
  ) {
    super(message);
    this.name = 'WebCrawlError';
  }
}

export interface CrawlServiceDeps {
  /** User-scoped, so Elasticsearch enforces index privileges */
  esClient: ElasticsearchClient;
  storage: CrawlStorage;
  taskManager: TaskManagerStartContract;
  logger: Logger;
}

export interface StartCrawlOptions {
  /** Used to grant the API key the crawl task runs with */
  request: KibanaRequest;
  url: string;
  maxDepth: number;
  maxDocuments: number;
  includePaths?: string[];
  excludePaths?: string[];
  indexName?: string;
  inferenceId?: string;
  seedUrls?: string[];
  sitemapUrls?: string[];
  fileExtensions?: string[];
  startedBy?: string;
  workflowId?: string;
}

export const toWebCrawl = (crawl: StoredCrawl): WebCrawl => ({
  id: crawl.id,
  indexName: crawl.index_name,
  inferenceId: crawl.inference_id,
  url: crawl.url,
  status: crawl.status,
  maxDepth: crawl.max_depth,
  maxDocuments: crawl.max_documents,
  includePaths: crawl.include_paths,
  excludePaths: crawl.exclude_paths,
  seedUrls: crawl.seed_urls,
  sitemapUrls: crawl.sitemap_urls,
  fileExtensions: crawl.file_extensions,
  documentsCount: crawl.documents_count,
  failedCount: crawl.failed_count,
  requestedCount: crawl.requested_count,
  queuedCount: crawl.queued_count,
  skippedByRobotsCount: crawl.skipped_robots_count,
  skippedByRulesCount: crawl.skipped_rules_count,
  purgedCount: crawl.purged_count,
  startedAt: crawl.started_at,
  finishedAt: crawl.finished_at,
  error: crawl.error,
  isStopping: crawl.status === 'running' && crawl.cancel_requested === true,
  startedBy: crawl.started_by,
  workflowId: crawl.workflow_id,
});

const isTaskScheduled = async (
  taskManager: TaskManagerStartContract,
  taskId: string
): Promise<boolean> => {
  try {
    await taskManager.get(taskId);
    return true;
  } catch (error) {
    if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
      return false;
    }
    throw error;
  }
};

/**
 * Marks a crawl as failed if it's recorded as running but its task is gone. The task writes its
 * outcome before it's removed, so we re-read the crawl first.
 */
const reconcileCrawl = async (
  { storage, taskManager }: Pick<CrawlServiceDeps, 'storage' | 'taskManager'>,
  crawl: StoredCrawl
): Promise<StoredCrawl | undefined> => {
  if (
    crawl.status !== 'running' ||
    Date.now() - Date.parse(crawl.updated_at) < INTERRUPTED_AFTER_MS ||
    (await isTaskScheduled(taskManager, crawl.id))
  ) {
    return crawl;
  }
  const latest = await storage.get(crawl.id);
  if (!latest || latest.status !== 'running') {
    return latest;
  }
  const now = new Date().toISOString();
  return storage.update(
    crawl.id,
    latest.cancel_requested
      ? { status: 'canceled', finished_at: now, updated_at: now }
      : { status: 'failed', finished_at: now, updated_at: now, error: INTERRUPTED_ERROR },
    { refresh: true }
  );
};

const notFound = (id: string): WebCrawlError =>
  new WebCrawlError(`No crawl found with ID ${id}`, 404);

const assertIndexPrivilege = async (
  esClient: ElasticsearchClient,
  indexName: string,
  privilege: 'read' | 'write'
): Promise<void> => {
  const { [indexName]: isAllowed } = await getIndexPrivileges(esClient, [indexName], privilege);
  if (!isAllowed) {
    throw new WebCrawlError(`Missing the ${privilege} privilege on ${indexName}`, 403);
  }
};

/** Crawls into indices the user can't read are reported as missing */
export const getCrawl = async (deps: CrawlServiceDeps, id: string): Promise<StoredCrawl> => {
  const crawl = await deps.storage.get(id);
  if (!crawl) {
    throw notFound(id);
  }
  const { [crawl.index_name]: canRead } = await getIndexPrivileges(
    deps.esClient,
    [crawl.index_name],
    'read'
  );
  const reconciled = canRead ? await reconcileCrawl(deps, crawl) : undefined;
  if (!reconciled) {
    throw notFound(id);
  }
  return reconciled;
};

export const listCrawls = async (deps: CrawlServiceDeps): Promise<StoredCrawl[]> => {
  const indexNames = await deps.storage.findIndexNames(MAX_LISTED_INDICES);
  const canRead = await getIndexPrivileges(deps.esClient, indexNames, 'read');
  const readableIndexNames = indexNames.filter((indexName) => canRead[indexName]);
  if (readableIndexNames.length === 0) {
    return [];
  }
  const crawls = await deps.storage.find({
    indexNames: readableIndexNames,
    size: WEB_CRAWLS_LIST_SIZE,
  });
  const reconciled = await Promise.all(crawls.map((crawl) => reconcileCrawl(deps, crawl)));
  return reconciled.filter((crawl): crawl is StoredCrawl => crawl !== undefined);
};

const normalizeRequestedUrls = (rawUrls: string[] = []): string[] | null => {
  const urls = rawUrls.map((rawUrl) => normalizeUrl(rawUrl, undefined, { isDiscovered: false }));
  return urls.every((url): url is string => url !== null) ? [...new Set(urls)] : null;
};

/** Only one crawl per index runs at a time, whichever alias it was started through */
export const startCrawl = async (
  deps: CrawlServiceDeps,
  {
    request,
    url: rawUrl,
    maxDepth,
    maxDocuments,
    includePaths: rawIncludePaths,
    excludePaths: rawExcludePaths,
    indexName: requestedIndexName,
    inferenceId: requestedInferenceId,
    seedUrls: rawSeedUrls,
    sitemapUrls: rawSitemapUrls,
    fileExtensions: rawFileExtensions,
    startedBy,
    workflowId,
  }: StartCrawlOptions
): Promise<StoredCrawl> => {
  const { esClient, storage, taskManager, logger } = deps;
  const url = normalizeUrl(rawUrl, undefined, { isDiscovered: false });
  if (!url) {
    throw new WebCrawlError('Enter a valid http or https URL', 400);
  }
  const seedUrls = normalizeRequestedUrls(rawSeedUrls)?.filter((seedUrl) => seedUrl !== url);
  const sitemapUrls = normalizeRequestedUrls(rawSitemapUrls);
  if (!seedUrls || !sitemapUrls) {
    throw new WebCrawlError('Start URLs and sitemap URLs must be valid http or https URLs', 400);
  }
  if (requestedIndexName !== undefined && !isValidCrawlIndexName(requestedIndexName)) {
    throw new WebCrawlError(
      'Enter a valid Elasticsearch index name: lowercase, without spaces or special characters, and not starting with a dot, hyphen, underscore or plus',
      400
    );
  }
  const indexName = requestedIndexName ?? getCrawlIndexName(url);
  if (!isValidCrawlIndexName(indexName)) {
    throw new WebCrawlError(
      `The index name derived from the URL, ${indexName}, cannot be used. Give the crawl an index name`,
      400
    );
  }
  const includePaths = normalizePathPrefixes(rawIncludePaths);
  const excludePaths = normalizePathPrefixes(rawExcludePaths);
  if (!includePaths || !excludePaths) {
    throw new WebCrawlError('Paths to include or exclude must start with a /', 400);
  }
  const fileExtensions = normalizeFileExtensions(rawFileExtensions);
  if (!fileExtensions) {
    throw new WebCrawlError(
      `File extensions must be among ${WEB_CRAWL_FILE_EXTENSIONS.join(', ')}`,
      400
    );
  }

  const endpoints = await listDocumentExtractionEndpoints(esClient);
  if (endpoints.length === 0) {
    throw new WebCrawlError(NO_INFERENCE_ENDPOINT_MESSAGE, 400);
  }
  const inferenceId = requestedInferenceId ?? endpoints[0].inferenceId;
  if (!endpoints.some((endpoint) => endpoint.inferenceId === inferenceId)) {
    throw new WebCrawlError(
      `${inferenceId} is not a document_extraction inference endpoint. Choose one of ${endpoints
        .map((endpoint) => endpoint.inferenceId)
        .join(', ')}`,
      400
    );
  }

  const indexMappings = await readCrawlIndexMappings(esClient, indexName);
  if (indexMappings) {
    await assertIndexPrivilege(esClient, indexName, 'write');
  }

  const targetIndices = [...new Set([indexName, ...Object.keys(indexMappings ?? {})])];
  const findActiveCrawls = () => storage.find({ targetIndices, statuses: ['running'], size: 10 });
  const activeCrawls = await Promise.all(
    (await findActiveCrawls()).map((crawl) => reconcileCrawl(deps, crawl))
  );
  if (activeCrawls.some((crawl) => crawl?.status === 'running')) {
    throw new WebCrawlError(`A crawl into ${indexName} is already running`, 409);
  }

  if (indexMappings) {
    await addCrawlFields(esClient, indexName, indexMappings).catch((error) => {
      if (error instanceof IncompatibleCrawlIndexError) {
        throw new WebCrawlError(error.message, 409);
      }
      if (error?.statusCode === 403) {
        throw new WebCrawlError(
          `Missing the manage privilege on ${indexName}, needed to add the fields a crawl relies on`,
          403
        );
      }
      throw error;
    });
  } else {
    await createCrawlIndex(esClient, indexName);
  }

  const id = uuidv4();
  const now = new Date().toISOString();
  const document: CrawlDocument = {
    url,
    index_name: indexName,
    target_indices: targetIndices,
    inference_id: inferenceId,
    status: 'running',
    max_depth: maxDepth,
    max_documents: maxDocuments,
    started_at: now,
    updated_at: now,
    documents_count: 0,
    failed_count: 0,
    requested_count: 0,
    queued_count: 0,
    skipped_robots_count: 0,
    skipped_rules_count: 0,
    purged_count: 0,
    include_paths: includePaths,
    exclude_paths: excludePaths,
    seed_urls: seedUrls,
    sitemap_urls: sitemapUrls,
    file_extensions: fileExtensions,
    started_by: startedBy,
    workflow_id: workflowId,
  };
  await storage.create(id, document);

  // Two requests can both pass the check above. Each then sees the other's record and backs off, so
  // at worst both are refused.
  if ((await findActiveCrawls()).some((crawl) => crawl.id !== id)) {
    await storage.delete(id);
    throw new WebCrawlError(`A crawl into ${indexName} is already running`, 409);
  }

  const params: WebCrawlTaskParams = {
    url,
    indexName,
    inferenceId,
    maxDepth,
    maxDocuments,
    includePaths,
    excludePaths,
    seedUrls,
    sitemapUrls,
    fileExtensions,
  };
  try {
    await taskManager.schedule(
      { id, taskType: WEB_CRAWL_TASK_TYPE, params, state: {} },
      { request }
    );
  } catch (error) {
    const failedAt = new Date().toISOString();
    await storage
      .update(
        id,
        {
          status: 'failed',
          finished_at: failedAt,
          updated_at: failedAt,
          error: 'The crawl could not be scheduled',
        },
        { refresh: true }
      )
      .catch((storageError) => {
        logger.warn(`Failed to record the web crawl scheduling failure: ${storageError.message}`);
      });
    throw error;
  }

  return { ...document, id };
};

/** Indexed pages are kept. The crawl ends as `canceled`. */
export const cancelCrawl = async (deps: CrawlServiceDeps, id: string): Promise<StoredCrawl> => {
  const crawl = await getCrawl(deps, id);
  await assertIndexPrivilege(deps.esClient, crawl.index_name, 'write');
  if (crawl.status !== 'running') {
    return crawl;
  }
  const updated = await deps.storage.update(id, { cancel_requested: true }, { refresh: true });
  if (!updated) {
    throw notFound(id);
  }
  return updated;
};

/** Only removes the history entry, not the index */
export const deleteCrawl = async (deps: CrawlServiceDeps, id: string): Promise<void> => {
  const crawl = await getCrawl(deps, id);
  await assertIndexPrivilege(deps.esClient, crawl.index_name, 'write');
  if (crawl.status === 'running') {
    throw new WebCrawlError('Stop the crawl before deleting it', 409);
  }
  await deps.storage.delete(id);
};

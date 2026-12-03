/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { TypeOf } from '@kbn/config-schema';
import type { CoreSetup, Logger } from '@kbn/core/server';
import type { TaskManagerSetupContract } from '@kbn/task-manager-plugin/server';
import { TaskCost, throwUnrecoverableError } from '@kbn/task-manager-plugin/server';
import {
  WEB_CRAWL_FILE_EXTENSIONS,
  WEB_CRAWL_MAX_DEPTH_LIMIT,
  WEB_CRAWL_MAX_DOCUMENTS_LIMIT,
  WEB_CRAWL_MAX_INFERENCE_ID_LENGTH,
  WEB_CRAWL_MAX_PATH_RULES,
  WEB_CRAWL_MAX_PATH_RULE_LENGTH,
  WEB_CRAWL_MAX_SEED_URLS,
  WEB_CRAWL_MAX_SITEMAP_URLS,
  WEB_CRAWL_MAX_URL_LENGTH,
} from '../../common/constants';
import type { WebCrawlerServerStartDependencies } from '../types';
import type { CrawlDocument, StoredCrawl } from './crawl_storage';
import { createCrawlStorage } from './crawl_storage';
import type { CrawlProgress } from './crawler';
import { crawlSite } from './crawler';

export const WEB_CRAWL_TASK_TYPE = 'web_crawler:crawl';
export const PROGRESS_INTERVAL_MS = 3_000;
const STOPPED_BY_TASK_MANAGER_ERROR = 'The crawl was stopped before it finished';

export const validateInteger = (value: number): string | undefined =>
  Number.isInteger(value) ? undefined : 'must be an integer';

export const pathRulesSchema = schema.arrayOf(
  schema.string({ minLength: 1, maxLength: WEB_CRAWL_MAX_PATH_RULE_LENGTH }),
  { maxSize: WEB_CRAWL_MAX_PATH_RULES, defaultValue: [] }
);

const urlSchema = schema.string({ minLength: 1, maxLength: WEB_CRAWL_MAX_URL_LENGTH });
export const seedUrlsSchema = schema.arrayOf(urlSchema, {
  maxSize: WEB_CRAWL_MAX_SEED_URLS,
  defaultValue: [],
});
export const sitemapUrlsSchema = schema.arrayOf(urlSchema, {
  maxSize: WEB_CRAWL_MAX_SITEMAP_URLS,
  defaultValue: [],
});

export const fileExtensionsSchema = schema.arrayOf(schema.string({ minLength: 1, maxLength: 16 }), {
  maxSize: WEB_CRAWL_FILE_EXTENSIONS.length,
  defaultValue: [],
});

const paramsSchema = schema.object({
  url: schema.string({ maxLength: 2048 }),
  indexName: schema.string({ maxLength: 255 }),
  inferenceId: schema.string({ maxLength: WEB_CRAWL_MAX_INFERENCE_ID_LENGTH }),
  maxDepth: schema.number({ min: 0, max: WEB_CRAWL_MAX_DEPTH_LIMIT, validate: validateInteger }),
  maxDocuments: schema.number({
    min: 1,
    max: WEB_CRAWL_MAX_DOCUMENTS_LIMIT,
    validate: validateInteger,
  }),
  includePaths: pathRulesSchema,
  excludePaths: pathRulesSchema,
  seedUrls: seedUrlsSchema,
  sitemapUrls: sitemapUrlsSchema,
  fileExtensions: fileExtensionsSchema,
});

export type WebCrawlTaskParams = TypeOf<typeof paramsSchema>;

interface RegisterWebCrawlTaskDeps {
  core: CoreSetup<WebCrawlerServerStartDependencies>;
  taskManager: TaskManagerSetupContract;
  logger: Logger;
}

export const registerWebCrawlTask = ({ core, taskManager, logger }: RegisterWebCrawlTaskDeps) => {
  taskManager.registerTaskDefinitions({
    [WEB_CRAWL_TASK_TYPE]: {
      title: 'Web crawl',
      description:
        'Crawls a website through a document_extraction inference endpoint and indexes its pages for full-text and semantic search.',
      // Up to 1000 extraction calls, 10 at a time and around 10s each, plus ingest-time inference.
      timeout: '1h',
      maxAttempts: 1,
      cost: TaskCost.Normal,
      paramsSchema,
      createTaskRunner: ({ taskInstance, fakeRequest, signal }) => ({
        run: async () => {
          if (!fakeRequest) {
            return throwUnrecoverableError(
              new Error('Web crawl task was scheduled without the API key it needs to run')
            );
          }

          const { id: crawlId } = taskInstance;
          const {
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
          } = taskInstance.params as WebCrawlTaskParams;
          const [{ elasticsearch }] = await core.getStartServices();
          const esClient = elasticsearch.client.asScoped(fakeRequest).asCurrentUser;
          const storage = createCrawlStorage(elasticsearch.client.asInternalUser, logger);

          // Aborted by Task Manager or when the user stops the crawl
          const crawlAbort = new AbortController();
          const stopCrawl = () => crawlAbort.abort();
          signal.addEventListener('abort', stopCrawl, { once: true });
          if (signal.aborted) {
            stopCrawl();
          }

          let progress: CrawlProgress = {
            documentsCount: 0,
            failedCount: 0,
            requestedCount: 0,
            queuedCount: 0,
            skippedByRobotsCount: 0,
            skippedByRulesCount: 0,
          };
          let purgedCount = 0;
          let wasCanceled = false;
          let pendingRecord: Promise<void> | undefined;
          const stopIfRequested = (crawl: StoredCrawl | undefined) => {
            if (crawl?.cancel_requested) {
              wasCanceled = true;
              stopCrawl();
            }
          };
          const toProgressPatch = (): Partial<CrawlDocument> => ({
            documents_count: progress.documentsCount,
            failed_count: progress.failedCount,
            requested_count: progress.requestedCount,
            queued_count: progress.queuedCount,
            skipped_robots_count: progress.skippedByRobotsCount,
            skipped_rules_count: progress.skippedByRulesCount,
            updated_at: new Date().toISOString(),
          });
          // Also the heartbeat that shows the crawl is still running
          const recordProgress = () => {
            pendingRecord ??= storage
              .update(crawlId, toProgressPatch(), { signal: crawlAbort.signal })
              .then(stopIfRequested)
              .catch((progressError: Error) => {
                logger.debug(
                  `Web crawl ${crawlId} could not record its progress: ${progressError.message}`
                );
              })
              .finally(() => {
                pendingRecord = undefined;
              });
          };
          // A stop can be requested while the task waits to run
          await storage
            .get(crawlId)
            .then(stopIfRequested)
            .catch((readError: Error) => {
              logger.debug(`Web crawl ${crawlId} could not read its state: ${readError.message}`);
            });
          const progressTimer = setInterval(recordProgress, PROGRESS_INTERVAL_MS);

          let error: string | undefined;
          try {
            const result = await crawlSite({
              esClient,
              logger,
              signal: crawlAbort.signal,
              url,
              additionalSeedUrls: seedUrls,
              sitemapUrls,
              indexName,
              inferenceId,
              crawlId,
              maxDepth,
              maxDocuments,
              pathRules: { includePaths, excludePaths },
              fileExtensions,
              onProgress: (latest) => {
                progress = latest;
              },
            });
            progress = {
              ...progress,
              documentsCount: result.documentsCount,
              failedCount: result.failedCount,
              queuedCount: 0,
              skippedByRobotsCount: result.skippedByRobotsCount,
              skippedByRulesCount: result.skippedByRulesCount,
            };
            ({ purgedCount } = result);
            if (result.aborted && !wasCanceled) {
              error = STOPPED_BY_TASK_MANAGER_ERROR;
            }
          } catch (crawlError) {
            error = crawlError.message;
            logger.warn(`Web crawl of ${url} into ${indexName} failed: ${crawlError.message}`);
          } finally {
            clearInterval(progressTimer);
            signal.removeEventListener('abort', stopCrawl);
          }

          let status: CrawlDocument['status'] = 'completed';
          if (wasCanceled) {
            status = 'canceled';
          } else if (error) {
            status = 'failed';
          }

          await pendingRecord;
          // Not tied to the signal: we still need to record the outcome after an abort
          await storage.update(
            crawlId,
            {
              ...toProgressPatch(),
              status,
              purged_count: purgedCount,
              finished_at: new Date().toISOString(),
              ...(status === 'failed' ? { error } : {}),
            },
            { refresh: true }
          );

          return { state: {} };
        },
      }),
    },
  });
};

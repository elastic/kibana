/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, Logger } from '@kbn/core/server';
import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import { createPollServerStepDefinition } from '@kbn/workflows-extensions/server';
import { z, lazySchema } from '@kbn/zod/v4';
import {
  WEB_CRAWL_DEFAULT_MAX_DEPTH,
  WEB_CRAWL_DEFAULT_MAX_DOCUMENTS,
} from '../../common/constants';
import { webCrawlStepCommonDefinition } from '../../common/web_crawl_step';
import type { WebCrawlerServerStartDependencies } from '../types';
import type { CrawlServiceDeps } from './crawl_service';
import { cancelCrawl, getCrawl, startCrawl } from './crawl_service';
import { createCrawlStorage } from './crawl_storage';

const POLL_INTERVAL_MS = 15_000;
// The crawl task times out after an hour. This leaves it time to record that.
const MAX_POLLS = (75 * 60_000) / POLL_INTERVAL_MS;

const stateSchema = lazySchema(() => z.object({ crawl_id: z.string() }));

type ContextManager = StepHandlerContext['contextManager'];

interface WebCrawlStepDeps {
  getStartServices: CoreSetup<WebCrawlerServerStartDependencies>['getStartServices'];
  logger: Logger;
}

/**
 * Starts a crawl as the workflow's user and polls until it's done, so later steps can use the
 * result
 */
export const getWebCrawlStepDefinition = ({ getStartServices, logger }: WebCrawlStepDeps) => {
  const getServiceDeps = async (contextManager: ContextManager): Promise<CrawlServiceDeps> => {
    const [{ elasticsearch }, { taskManager }] = await getStartServices();
    return {
      esClient: contextManager.getScopedEsClient(),
      storage: createCrawlStorage(elasticsearch.client.asInternalUser, logger),
      taskManager,
      logger,
    };
  };

  return createPollServerStepDefinition({
    ...webCrawlStepCommonDefinition,
    stateSchema,
    start: async ({ input, contextManager, abortSignal }) => {
      const { workflow, execution } = contextManager.getContext();
      const deps = await getServiceDeps(contextManager);
      const crawl = await startCrawl(deps, {
        request: contextManager.getFakeRequest(),
        url: input.url,
        maxDepth: input.max_depth ?? WEB_CRAWL_DEFAULT_MAX_DEPTH,
        maxDocuments: input.max_documents ?? WEB_CRAWL_DEFAULT_MAX_DOCUMENTS,
        includePaths: input.include_paths,
        excludePaths: input.exclude_paths,
        indexName: input.index_name,
        inferenceId: input.inference_id,
        seedUrls: input.seed_urls,
        sitemapUrls: input.sitemap_urls,
        fileExtensions: input.file_extensions,
        startedBy: execution.executedBy,
        workflowId: workflow.id,
      });
      // `onCancel` has no crawl to stop when the workflow is canceled while the crawl starts
      if (abortSignal.aborted) {
        await cancelCrawl(deps, crawl.id);
      }
      return { state: { crawl_id: crawl.id } };
    },
    poll: async ({ state, contextManager }) => {
      if (!state) {
        throw new Error('The crawl step was polled before it started a crawl');
      }
      const crawl = await getCrawl(await getServiceDeps(contextManager), state.crawl_id);
      switch (crawl.status) {
        case 'running':
          return undefined;
        case 'failed':
          return { error: new Error(crawl.error ?? `The crawl of ${crawl.url} failed`) };
        default:
          return {
            output: {
              crawl_id: crawl.id,
              index_name: crawl.index_name,
              status: crawl.status,
              documents_count: crawl.documents_count,
              failed_count: crawl.failed_count,
              purged_count: crawl.purged_count ?? 0,
            },
          };
      }
    },
    onCancel: async (context) => {
      // Canceled before `start` returned, so there's no crawl to stop
      if ('state' in context && context.state) {
        const deps = await getServiceDeps(context.contextManager);
        await cancelCrawl(deps, context.state.crawl_id);
      }
    },
    policy: { strategy: 'fixed', intervalMs: POLL_INTERVAL_MS },
    ceilings: { maxAttempts: MAX_POLLS, maxWaitMs: POLL_INTERVAL_MS },
  });
};

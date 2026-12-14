/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { omitBy } from 'lodash';
import { stringifyWorkflowDefinition } from '@kbn/workflows-yaml';
import { WEB_CRAWL_WORKFLOW_TAG } from './constants';
import type { WebCrawlScheduleRequest } from './types';
import { WEB_CRAWL_STEP_ID } from './web_crawl_step';

const isUnset = (value: unknown): boolean =>
  value === undefined || (Array.isArray(value) && value.length === 0);

export const buildWebCrawlWorkflowYaml = ({
  url,
  maxDepth,
  maxDocuments,
  includePaths,
  excludePaths,
  indexName,
  inferenceId,
  seedUrls,
  sitemapUrls,
  fileExtensions,
  every,
  unit,
}: WebCrawlScheduleRequest): string =>
  stringifyWorkflowDefinition({
    version: '1',
    name: `Web crawl: ${url}`,
    description: `Crawls ${url} every ${every}${unit}. Created from the web crawls page.`,
    enabled: true,
    tags: [WEB_CRAWL_WORKFLOW_TAG],
    triggers: [{ type: 'scheduled', with: { every: `${every}${unit}` } }, { type: 'manual' }],
    steps: [
      {
        name: 'crawl',
        type: WEB_CRAWL_STEP_ID,
        with: omitBy(
          {
            url,
            max_depth: maxDepth,
            max_documents: maxDocuments,
            include_paths: includePaths,
            exclude_paths: excludePaths,
            index_name: indexName,
            inference_id: inferenceId,
            seed_urls: seedUrls,
            sitemap_urls: sitemapUrls,
            file_extensions: fileExtensions,
          },
          isUnset
        ),
      },
    ],
  });

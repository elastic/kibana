/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ManagedWorkflowDefinition, ManagedWorkflowTemplateValues } from '../../types';
import { readManagedWorkflowYaml } from '../read_managed_workflow_yaml';

export const WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID = 'system-web-crawler-scheduled-crawl';

export const WEB_CRAWLER_SCHEDULE_UNITS = ['h', 'd'] as const;
export type WebCrawlerScheduleUnit = (typeof WEB_CRAWLER_SCHEDULE_UNITS)[number];

export interface WebCrawlerScheduledCrawlTemplateValues extends ManagedWorkflowTemplateValues {
  url: string;
  indexName: string;
  inferenceId: string;
  maxDepth: number;
  maxDocuments: number;
  includePaths?: string[];
  excludePaths?: string[];
  seedUrls?: string[];
  sitemapUrls?: string[];
  fileExtensions?: string[];
  every: number;
  unit: WebCrawlerScheduleUnit;
}

const TEMPLATE_TOKEN = /__[A-Z_]+__/g;

const renderJsonTemplate = (template: string, values: Record<string, unknown>): string =>
  template.replace(TEMPLATE_TOKEN, (token) =>
    token in values ? (JSON.stringify(values[token]) ?? 'null') : token
  );

const renderScheduledCrawlYaml = ({
  url,
  indexName,
  inferenceId,
  maxDepth,
  maxDocuments,
  includePaths = [],
  excludePaths = [],
  seedUrls = [],
  sitemapUrls = [],
  fileExtensions = [],
  every,
  unit,
}: WebCrawlerScheduledCrawlTemplateValues): string => {
  const interval = `${every}${unit}`;
  // User-supplied strings and lists live in `consts` so Liquid does not evaluate template syntax
  // at runtime; every token is JSON-encoded so special characters cannot change YAML structure.
  return renderJsonTemplate(readManagedWorkflowYaml(__dirname, 'scheduled_crawl.yaml'), {
    __NAME__: `Web crawl: ${url}`,
    __DESCRIPTION__: `Crawls ${url} every ${interval}.`,
    __URL__: url,
    __INDEX_NAME__: indexName,
    __INFERENCE_ID__: inferenceId,
    __INCLUDE_PATHS__: includePaths,
    __EXCLUDE_PATHS__: excludePaths,
    __SEED_URLS__: seedUrls,
    __SITEMAP_URLS__: sitemapUrls,
    __FILE_EXTENSIONS__: fileExtensions,
    __EVERY__: interval,
    __MAX_DEPTH__: maxDepth,
    __MAX_DOCUMENTS__: maxDocuments,
  });
};

// `restorable` preserves enablement (and its Task Manager schedule) across managed upgrades.
export const WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW = {
  id: WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID,
  pluginId: 'webCrawler',
  version: 1,
  billable: false,
  yamlTemplate: renderScheduledCrawlYaml,
  management: {
    lifecycle: 'dynamic',
    versionStrategy: 'auto',
    enablement: 'restorable',
  },
} as const satisfies ManagedWorkflowDefinition<WebCrawlerScheduledCrawlTemplateValues>;

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { PropsWithChildren, ReactElement } from 'react';
import { render } from '@testing-library/react';
import { EuiThemeProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient } from '@kbn/react-query';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { WebCrawl, WebCrawlSchedule } from '../common/types';
import type { WebCrawlerServices } from './types';

interface WebCrawlerTestContextOptions {
  services?: Partial<WebCrawlerServices>;
}

const WebCrawlerTestContext = ({
  services = {},
  children,
}: PropsWithChildren<WebCrawlerTestContextOptions>) => (
  <EuiThemeProvider>
    <I18nProvider>
      <KibanaContextProvider services={services as WebCrawlerServices}>
        {children}
      </KibanaContextProvider>
    </I18nProvider>
  </EuiThemeProvider>
);

export const renderWithWebCrawlerContext = (
  ui: ReactElement,
  options: WebCrawlerTestContextOptions = {}
) => render(<WebCrawlerTestContext {...options}>{ui}</WebCrawlerTestContext>);

export const webCrawlerContextWrapper =
  (options: WebCrawlerTestContextOptions = {}) =>
  ({ children }: PropsWithChildren) => (
    <WebCrawlerTestContext {...options}>{children}</WebCrawlerTestContext>
  );

export const createTestQueryClient = (): QueryClient =>
  new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
  });

export const createWebCrawl = (overrides: Partial<WebCrawl> = {}): WebCrawl => ({
  id: 'crawl-1',
  indexName: 'web-crawl-example-com',
  inferenceId: '.jina-reader',
  url: 'https://example.com',
  status: 'running',
  maxDepth: 2,
  maxDocuments: 500,
  includePaths: [],
  excludePaths: [],
  seedUrls: [],
  sitemapUrls: [],
  fileExtensions: [],
  documentsCount: 0,
  failedCount: 0,
  requestedCount: 0,
  queuedCount: 0,
  skippedByRobotsCount: 0,
  skippedByRulesCount: 0,
  purgedCount: 0,
  startedAt: '2026-01-01T00:00:00.000Z',
  isStopping: false,
  ...overrides,
});

export const createWebCrawlSchedule = (
  overrides: Partial<WebCrawlSchedule> = {}
): WebCrawlSchedule => ({
  id: 'system-web-crawler-scheduled-crawl-1',
  name: 'Web crawl: https://example.com/',
  url: 'https://example.com/',
  indexName: 'web-crawl-example-com',
  inferenceId: '.jina-reader',
  maxDepth: 2,
  maxDocuments: 500,
  includePaths: [],
  excludePaths: [],
  seedUrls: [],
  sitemapUrls: [],
  fileExtensions: [],
  every: 1,
  unit: 'd',
  enabled: true,
  version: 1,
  ...overrides,
});

export const createHttpError = (message: string, statusCode = 400) => ({
  name: 'Error',
  message: 'Request failed',
  body: { statusCode, message },
});

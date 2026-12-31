/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type WebCrawlStatus = 'running' | 'completed' | 'failed' | 'canceled';

export interface WebCrawlStartRequest {
  url: string;
  maxDepth?: number;
  maxDocuments?: number;
  /** Only pages under one of these path prefixes are crawled */
  includePaths?: string[];
  /** Path prefixes to skip. Wins over `includePaths`. */
  excludePaths?: string[];
  indexName?: string;
  inferenceId: string;
  seedUrls?: string[];
  sitemapUrls?: string[];
  fileExtensions?: string[];
}

export interface WebCrawl {
  id: string;
  indexName: string;
  inferenceId: string;
  url: string;
  status: WebCrawlStatus;
  maxDepth: number;
  maxDocuments: number;
  includePaths: string[];
  excludePaths: string[];
  seedUrls: string[];
  sitemapUrls: string[];
  fileExtensions: string[];
  documentsCount: number;
  failedCount: number;
  /** Includes failed requests */
  requestedCount: number;
  queuedCount: number;
  skippedByRobotsCount: number;
  skippedByRulesCount: number;
  /** Pages deleted from the index because this crawl didn't find them anymore */
  purgedCount: number;
  startedAt: string;
  finishedAt?: string;
  error?: string;
  isStopping: boolean;
  startedBy?: string;
  workflowId?: string;
}

export interface WebCrawlInferenceEndpoint {
  inferenceId: string;
  service: string;
}

export interface WebCrawlInferenceEndpointsResponse {
  /** Default endpoint first */
  endpoints: WebCrawlInferenceEndpoint[];
}

export interface WebCrawlIndicesResponse {
  indices: string[];
}

export interface WebCrawlListResponse {
  crawls: WebCrawl[];
}

export type WebCrawlScheduleUnit = 'h' | 'd';

export interface WebCrawlScheduleRequest extends WebCrawlStartRequest {
  every: number;
  unit: WebCrawlScheduleUnit;
  enabled?: boolean;
}

export interface WebCrawlScheduleUpdateRequest extends WebCrawlScheduleRequest {
  expectedVersion?: number;
}

export interface WebCrawlSchedule {
  id: string;
  name: string;
  url: string;
  indexName: string;
  inferenceId: string;
  maxDepth: number;
  maxDocuments: number;
  includePaths: string[];
  excludePaths: string[];
  seedUrls: string[];
  sitemapUrls: string[];
  fileExtensions: string[];
  every: number;
  unit: WebCrawlScheduleUnit;
  enabled: boolean;
  version?: number;
}

export interface WebCrawlScheduleListResponse {
  available: boolean;
  schedules: WebCrawlSchedule[];
}

export interface WebCrawlScheduleSetEnabledResponse {
  id: string;
  enabled: boolean;
  version?: number;
  previousVersion?: number;
}

export interface WebCrawlScheduleRunResponse {
  executionId: string;
}

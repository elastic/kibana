/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QUERY_TYPES } from './constants';

export type QueryLogsStatusResponse =
  | { state: 'waiting' | 'notEnabled' }
  | { state: 'enabled'; loggingEnabled?: false; clusterUuid?: string }
  | { state: 'noAccess'; missingPrivilege: 'read' | 'monitor' };

export interface SummaryRequest {
  range: '1h' | '24h' | '7d';
  to: number;
  clusterUuid?: string;
  includeBackground?: boolean;
}

export type QuerySourceKind = 'apiKey' | 'user';

export interface QueryListOptions {
  problem?: 'any' | 'failed' | 'timedOut' | 'partial';
  slowOnly?: boolean;
  queryType?: (typeof QUERY_TYPES)[number];
  source?: string;
  sourceKind?: QuerySourceKind;
  /** Owner of the selected API key. Omitted when that key has no owner. */
  sourceOwner?: string;
  sortField: 'timestamp' | 'duration';
  sortDirection: 'asc' | 'desc';
}

export type QueriesRequest = SummaryRequest & QueryListOptions;

export interface QueryLogSource {
  apiKey?: string;
  user?: string;
  count: number;
  p95: number | null;
  problems: number;
}

export interface QueryLogRow {
  id: string;
  timestamp?: number;
  duration?: number;
  queryType?: string;
  indices: string[];
  cluster?: string;
  userOrApiKey?: string;
  problem: boolean;
}

export interface QueryLogDetails {
  query?: string;
  filter?: string;
  params?: string;
  errorType?: string;
  errorMessage?: string;
  timedOut?: boolean;
  cancelled?: boolean;
  failedShards?: number;
  remoteClusters?: number;
  failedClusters?: number;
  partialClusters?: number;
  traceId?: string;
  opaqueId?: string;
  cpuNs?: number;
  waitNs?: number;
  loadNs?: number;
  peakMemoryBytes?: number;
}

interface LatencyPercentiles {
  median: number | null;
  p95: number | null;
}

export interface QueryLogsSummary extends LatencyPercentiles {
  from: number;
  to: number;
  intervalMs: number;
  clusters: Array<{ uuid: string; name?: string }>;
  total: number;
  problems: number;
  failed: number;
  timedOut: number;
  partial: number;
  hidden: number;
  hiddenProblems: number;
  slow: number;
  buckets: Array<LatencyPercentiles & { timestamp: number; count: number; problems: number }>;
}

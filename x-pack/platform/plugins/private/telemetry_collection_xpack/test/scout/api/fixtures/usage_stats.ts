/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture } from '@kbn/scout';
import { INTERNAL_HEADERS, USAGE_STATS_PATH } from './constants';

interface SavedObjectsIndexStats {
  alias: string;
  docsCount: number;
  docsDeleted: number;
  storeSizeBytes: number;
  primaryStoreSizeBytes: number;
  savedObjectsDocsCount: number;
}

interface KibanaPluginsStats {
  apm: { services_per_agent: unknown };
  infraops: { last_24_hours: unknown };
  kql: { defaultQueryLanguage: unknown };
  maps: Record<string, unknown>;
  saved_objects_counts: {
    total: number;
    by_type: Array<{ type: string; count: number }>;
    others: number;
    non_registered_types: string[];
  };
  reporting: { enabled: unknown };
  rollups: { index_patterns: unknown };
  spaces: { available: unknown };
  fileUpload: { file_upload: { index_creation_count: unknown } };
  core: { services: { savedObjects: { indices: SavedObjectsIndexStats[] } } };
}

interface KibanaStats {
  count: number;
  indices: number;
  dashboard: { total: unknown };
  graph_workspace: { total: unknown };
  index_pattern: { total: unknown };
  search: { total: unknown };
  visualization: { total: unknown };
  os: {
    platforms: Array<{ platform: unknown; count: number }>;
    platformReleases: Array<{ platformRelease: unknown; count: number }>;
  };
  plugins: KibanaPluginsStats;
}

/** The parts of a cluster's usage that the tests read. */
export interface UsageStats {
  [key: string]: unknown;
  collection: string;
  collectionSource: string;
  cacheDetails: { updatedAt: string; fetchedAt: string };
  license: { issuer: unknown; status: string };
  stack_stats: {
    [key: string]: unknown;
    kibana: KibanaStats;
    xpack: Record<string, Record<string, unknown>>;
    logstash?: { [key: string]: unknown; cluster_stats: Record<string, unknown> };
  };
}

interface UsageStatsRequest {
  cookieHeader: Record<string, string>;
  unencrypted: boolean;
  refreshCache?: boolean;
}

/** Requests the usage of every cluster known to Kibana as the logged-in user. */
export const postUsageStats = (
  apiClient: ApiClientFixture,
  { cookieHeader, ...body }: UsageStatsRequest
) =>
  apiClient.post(USAGE_STATS_PATH, {
    headers: { ...INTERNAL_HEADERS, ...cookieHeader },
    body,
    responseType: 'json',
  });

/** Lists every key path of the object, up to 3 levels deep. */
export const flatKeys = (source: unknown, path: string[] = []): string[] => {
  const isBranch = typeof source === 'object' && source !== null && Object.keys(source).length > 0;
  if (path.length === 3 || !isBranch) {
    return path.length > 0 ? [path.join('.')] : [];
  }
  return Object.entries(source).flatMap(([key, value]) => flatKeys(value, [...path, key]));
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { IStorageClient, IndexStorageSettings } from '@kbn/storage-adapter';
import { StorageIndexAdapter, types } from '@kbn/storage-adapter';
import type { WebCrawlStatus } from '../../common/types';

/**
 * One document per crawl, updated in place while it runs, so this index holds both running crawls
 * and history. That's why it isn't a data stream.
 *
 * `.kibana_*` indices are system indices: hidden from users, writable by the Kibana system user.
 */
export const WEB_CRAWLS_INDEX_NAME = '.kibana_web_crawls';

const crawlStorageSettings = {
  name: WEB_CRAWLS_INDEX_NAME,
  schema: {
    properties: {
      url: types.keyword({ ignore_above: 2048 }),
      index_name: types.keyword({}),
      target_indices: types.keyword({}),
      inference_id: types.keyword({}),
      status: types.keyword({}),
      max_depth: types.long({}),
      max_documents: types.long({}),
      started_at: types.date({}),
      updated_at: types.date({}),
      finished_at: types.date({}),
      documents_count: types.long({}),
      failed_count: types.long({}),
      requested_count: types.long({}),
      queued_count: types.long({}),
      error: types.text({ index: false }),
      cancel_requested: types.boolean({}),
      started_by: types.keyword({}),
      workflow_id: types.keyword({}),
      include_paths: types.keyword({}),
      exclude_paths: types.keyword({}),
      seed_urls: types.keyword({ ignore_above: 2048 }),
      sitemap_urls: types.keyword({ ignore_above: 2048 }),
      file_extensions: types.keyword({}),
      skipped_robots_count: types.long({}),
      skipped_rules_count: types.long({}),
      purged_count: types.long({}),
    },
  },
} satisfies IndexStorageSettings;

export interface CrawlDocument {
  url: string;
  index_name: string;
  /** `index_name` and the indices behind it, as it can be an alias */
  target_indices: string[];
  inference_id?: string;
  status: WebCrawlStatus;
  max_depth: number;
  max_documents: number;
  started_at: string;
  updated_at: string;
  finished_at?: string;
  documents_count: number;
  failed_count: number;
  requested_count: number;
  queued_count: number;
  error?: string;
  cancel_requested?: boolean;
  started_by?: string;
  workflow_id?: string;
  include_paths: string[];
  exclude_paths: string[];
  seed_urls: string[];
  sitemap_urls: string[];
  file_extensions: string[];
  skipped_robots_count: number;
  skipped_rules_count: number;
  purged_count: number;
}

export interface StoredCrawl extends CrawlDocument {
  id: string;
}

type CrawlStorageClient = IStorageClient<typeof crawlStorageSettings, CrawlDocument>;

export interface CrawlStorage {
  /** Throws a 409 if the ID already exists */
  create: (id: string, document: CrawlDocument) => Promise<void>;
  /** Real-time read, doesn't wait for a refresh */
  get: (id: string) => Promise<StoredCrawl | undefined>;
  /**
   * Partial update, so writers of different fields don't overwrite each other. Returns the stored
   * crawl, or `undefined` if it's gone.
   */
  update: (
    id: string,
    patch: Partial<CrawlDocument>,
    options?: { refresh?: boolean; signal?: AbortSignal }
  ) => Promise<StoredCrawl | undefined>;
  find: (options: {
    indexNames?: string[];
    targetIndices?: string[];
    statuses?: WebCrawlStatus[];
    size: number;
  }) => Promise<StoredCrawl[]>;
  /** The names crawls were given to write to, most recently crawled first */
  findIndexNames: (size: number) => Promise<string[]>;
  delete: (id: string) => Promise<boolean>;
}

const undefinedWhenNotFound = (error: { statusCode?: number }): undefined => {
  if (error?.statusCode === 404) {
    return undefined;
  }
  throw error;
};

export const createCrawlStorage = (esClient: ElasticsearchClient, logger: Logger): CrawlStorage => {
  const client: CrawlStorageClient = new StorageIndexAdapter<
    typeof crawlStorageSettings,
    CrawlDocument
  >(esClient, logger, crawlStorageSettings).getClient();

  return {
    create: async (id, document) => {
      await client.index({ id, document, op_type: 'create', refresh: true });
    },

    // The storage client reads through search, which lags behind writes. These two use the alias
    // directly to read and patch the live document.
    get: async (id) => {
      const response = await esClient
        .get<CrawlDocument>({ index: WEB_CRAWLS_INDEX_NAME, id })
        .catch(undefinedWhenNotFound);
      return response?._source ? { ...response._source, id } : undefined;
    },

    update: async (id, patch, { refresh = false, signal } = {}) => {
      const response = await esClient
        .update<CrawlDocument, Partial<CrawlDocument>, CrawlDocument>(
          {
            index: WEB_CRAWLS_INDEX_NAME,
            id,
            doc: patch,
            refresh,
            retry_on_conflict: 3,
            _source: true,
          },
          { signal }
        )
        .catch(undefinedWhenNotFound);
      return response?.get?._source ? { ...response.get._source, id } : undefined;
    },

    find: async ({ indexNames, targetIndices, statuses, size }) => {
      const { hits } = await client.search({
        size,
        track_total_hits: false,
        sort: [{ started_at: { order: 'desc' } }],
        query: {
          bool: {
            filter: [
              ...(indexNames ? [{ terms: { index_name: indexNames } }] : []),
              ...(targetIndices ? [{ terms: { target_indices: targetIndices } }] : []),
              ...(statuses ? [{ terms: { status: statuses } }] : []),
            ],
          },
        },
      });
      return hits.hits.flatMap(({ _id: id, _source: document }) =>
        id && document ? [{ ...document, id }] : []
      );
    },

    findIndexNames: async (size) => {
      const { aggregations } = await client.search({
        size: 0,
        track_total_hits: false,
        aggs: {
          index_names: {
            terms: { field: 'index_name', size, order: { last_started_at: 'desc' } },
            aggs: { last_started_at: { max: { field: 'started_at' } } },
          },
        },
      });
      return aggregations?.index_names.buckets.map(({ key }) => String(key)) ?? [];
    },

    delete: async (id) => {
      const { result } = await client.delete({ id, refresh: true });
      return result === 'deleted';
    },
  };
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomBytes } from 'crypto';
import type { EsClient, RoleApiCredentials } from '@kbn/scout';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { ReindexStatus } from '@kbn/upgrade-assistant-pkg-common';
import { apiTest, testData } from '../fixtures';
import {
  cleanupIndices,
  cleanupReindexOperationsForIndices,
  createSystemIndicesEsClient,
  waitForReindexToComplete,
} from '../fixtures/helpers';

const { API_BASE_PATH, COMMON_HEADERS } = testData;

const LARGE_DOCS_INDEX = 'batch-size-large-docs';
const LARGE_DOCS_REINDEXED_INDEX = `reindexed-v9-${LARGE_DOCS_INDEX}`;
const SMALL_DOCS_INDEX = 'batch-size-small-docs';
const SMALL_DOCS_REINDEXED_INDEX = `reindexed-v9-${SMALL_DOCS_INDEX}`;
const SOURCE_INDICES = [LARGE_DOCS_INDEX, SMALL_DOCS_INDEX];
const SUITE_INDICES = [
  LARGE_DOCS_INDEX,
  LARGE_DOCS_REINDEXED_INDEX,
  SMALL_DOCS_INDEX,
  SMALL_DOCS_REINDEXED_INDEX,
];

// Mirrors the server-side constants in `server/src/lib/reindex_service.ts`.
const DEFAULT_REINDEX_BATCH_SIZE = 1000;
const TARGET_REINDEX_BATCH_BYTES = 10 * 1024 * 1024;

const LARGE_DOC_COUNT = 30;
// Base64-encoded random bytes barely compress, so each document takes ~720 KB on disk and the
// resolved batch size lands mid-way between 14 and 15 (10 MiB / ~720 KB ≈ 14.5), away from the
// rounding boundaries where background merges could shift it.
const LARGE_DOC_PAYLOAD_BYTES = 527 * 1024;
const LARGE_DOCS_BULK_CHUNK = 10;
const SMALL_DOC_COUNT = 1500;

const createSingleShardIndex = async (esClient: EsClient, index: string) => {
  await esClient.indices.create({
    index,
    settings: {
      number_of_shards: 1,
      number_of_replicas: 0,
      'index.store.stats_refresh_interval': '0s',
    },
    mappings: { properties: { payload: { type: 'binary' }, seq: { type: 'integer' } } },
  });
};

const seedLargeDocsIndex = async (esClient: EsClient) => {
  await createSingleShardIndex(esClient, LARGE_DOCS_INDEX);
  for (let start = 0; start < LARGE_DOC_COUNT; start += LARGE_DOCS_BULK_CHUNK) {
    const docs = Array.from({ length: LARGE_DOCS_BULK_CHUNK }, (_, offset) => ({
      seq: start + offset,
      payload: randomBytes(LARGE_DOC_PAYLOAD_BYTES).toString('base64'),
    }));
    await esClient.bulk({
      index: LARGE_DOCS_INDEX,
      operations: docs.flatMap((doc) => [{ index: {} }, doc]),
    });
  }
  await esClient.indices.refresh({ index: LARGE_DOCS_INDEX });
};

const seedSmallDocsIndex = async (esClient: EsClient) => {
  await createSingleShardIndex(esClient, SMALL_DOCS_INDEX);
  await esClient.bulk({
    index: SMALL_DOCS_INDEX,
    refresh: 'wait_for',
    operations: Array.from({ length: SMALL_DOC_COUNT }, (_, seq) => [
      { index: {} },
      { seq },
    ]).flat(),
  });
};

/** Returns the batch size the reindex service is expected to derive from the average primary document size. */
const getExpectedBatchSize = async (esClient: EsClient, index: string): Promise<number> => {
  const stats = await esClient.indices.stats({ index, metric: ['docs', 'store'] });
  const primaries = stats.indices?.[index]?.primaries;
  const avgDocBytes = (primaries?.store?.size_in_bytes ?? 0) / (primaries?.docs?.count ?? 1);
  return Math.max(
    1,
    Math.min(DEFAULT_REINDEX_BATCH_SIZE, Math.floor(TARGET_REINDEX_BATCH_BYTES / avgDocBytes))
  );
};

/** Returns the number of scroll batches the completed Elasticsearch reindex task processed. */
const getReindexTaskBatches = async (esClient: EsClient, taskId: string): Promise<number> => {
  const task = await esClient.tasks.get({ task_id: taskId });
  expect(task.completed).toBe(true);
  return task.response?.batches;
};

// Stateful only: reindexing writes directly to the `.kibana` system index, not allowed on serverless.
apiTest.describe('Reindex service API batch size', { tag: tags.stateful.classic }, () => {
  let adminCredentials: RoleApiCredentials;
  let headers: Record<string, string>;
  let sysEsClient: EsClient;

  apiTest.beforeAll(async ({ requestAuth, config, esClient }) => {
    adminCredentials = await requestAuth.getApiKey('admin');
    headers = { ...COMMON_HEADERS, ...adminCredentials.apiKeyHeader };
    sysEsClient = await createSystemIndicesEsClient(esClient, config);

    await cleanupReindexOperationsForIndices(sysEsClient, SOURCE_INDICES);
    await cleanupIndices(esClient, SUITE_INDICES);
  });

  apiTest.afterEach(async ({ esClient }) => {
    await cleanupReindexOperationsForIndices(sysEsClient, SOURCE_INDICES);
    await cleanupIndices(esClient, SUITE_INDICES);
  });

  apiTest.afterAll(async () => {
    await sysEsClient.close();
  });

  apiTest(
    'reindexes large documents in batches sized by the average document size',
    async ({ apiClient, esClient }) => {
      await seedLargeDocsIndex(esClient);
      const expectedBatchSize = await getExpectedBatchSize(esClient, LARGE_DOCS_INDEX);
      expect(expectedBatchSize).toBeGreaterThan(1);
      expect(expectedBatchSize).toBeLessThan(LARGE_DOC_COUNT);

      const newIndexName = LARGE_DOCS_REINDEXED_INDEX;
      const response = await apiClient.post(API_BASE_PATH, {
        headers,
        body: { indexName: LARGE_DOCS_INDEX, newIndexName },
      });
      expect(response).toHaveStatusCode(200);

      const lastState = await waitForReindexToComplete(apiClient, headers, LARGE_DOCS_INDEX);
      expect(lastState.errorMessage).toBeNull();
      expect(lastState.status).toBe(ReindexStatus.completed);
      expect((await esClient.count({ index: newIndexName })).count).toBe(LARGE_DOC_COUNT);

      // The default batch size of 1000 would copy every document in a single batch.
      const batches = await getReindexTaskBatches(esClient, lastState.reindexTaskId);
      expect(batches).toBe(Math.ceil(LARGE_DOC_COUNT / expectedBatchSize));
    }
  );

  apiTest(
    'reindexes small documents with the default batch size',
    async ({ apiClient, esClient }) => {
      await seedSmallDocsIndex(esClient);
      expect(await getExpectedBatchSize(esClient, SMALL_DOCS_INDEX)).toBe(
        DEFAULT_REINDEX_BATCH_SIZE
      );

      const newIndexName = SMALL_DOCS_REINDEXED_INDEX;
      const response = await apiClient.post(API_BASE_PATH, {
        headers,
        body: { indexName: SMALL_DOCS_INDEX, newIndexName },
      });
      expect(response).toHaveStatusCode(200);

      const lastState = await waitForReindexToComplete(apiClient, headers, SMALL_DOCS_INDEX);
      expect(lastState.errorMessage).toBeNull();
      expect(lastState.status).toBe(ReindexStatus.completed);
      expect((await esClient.count({ index: newIndexName })).count).toBe(SMALL_DOC_COUNT);

      const batches = await getReindexTaskBatches(esClient, lastState.reindexTaskId);
      expect(batches).toBe(Math.ceil(SMALL_DOC_COUNT / DEFAULT_REINDEX_BATCH_SIZE));
    }
  );
});

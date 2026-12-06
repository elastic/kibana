/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient, RoleApiCredentials } from '@kbn/scout';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { ReindexStatus } from '@kbn/upgrade-assistant-pkg-common';
import { ReindexStep } from '../../../../common';
import { apiTest, testData } from '../fixtures';
import {
  cleanupIndices,
  cleanupReindexOperationsForIndices,
  createPausedReindexOperation,
  createSystemIndicesEsClient,
  createTaskResult,
  deleteTaskResult,
  loadDummydata,
  waitForReindexToComplete,
} from '../fixtures/helpers';

const { API_BASE_PATH, COMMON_HEADERS } = testData;

const SOURCE_INDEX = 'task-failure-dummydata';
const REINDEXED_INDEX = `reindexed-v8-${SOURCE_INDEX}`;

// The node ID must not belong to the cluster so `GET _tasks/<id>` reads the seeded `.tasks` doc.
const TASK_NODE_ID = 'scout-reindex-missing-node';
const TASK_NUMERIC_ID = 1;
const TASK_ID = `${TASK_NODE_ID}:${TASK_NUMERIC_ID}`;

// The `.tasks` mapping is strict and has no `task.cancelled` field, so a stored cancellation is
// expressed through the (unmapped) `task.status.canceled` reason.
const buildTask = ({ canceled }: { canceled?: string } = {}) => ({
  node: TASK_NODE_ID,
  id: TASK_NUMERIC_ID,
  type: 'transport',
  action: 'indices:data/write/reindex',
  description: `reindex from [${SOURCE_INDEX}] to [${REINDEXED_INDEX}]`,
  start_time_in_millis: Date.now(),
  running_time_in_nanos: 1_000_000,
  cancellable: true,
  headers: {},
  status: {
    total: 3,
    created: 0,
    updated: 0,
    deleted: 0,
    batches: 1,
    ...(canceled ? { canceled } : {}),
  },
});

const buildResponse = ({ timedOut = false }: { timedOut?: boolean } = {}) => ({
  took: 1,
  timed_out: timedOut,
  total: 3,
  created: 0,
  updated: 0,
  deleted: 0,
  batches: 1,
  failures: [],
});

const FAILED_TASK_CASES = [
  {
    title: 'the task completed with a top-level error',
    taskResult: {
      completed: true,
      task: buildTask(),
      error: {
        type: 'circuit_breaking_exception',
        reason: '[parent] Data too large',
      },
    },
    expectedError: 'Reindexing failed',
  },
  {
    title: 'the task was cancelled by something other than the user',
    taskResult: {
      completed: true,
      task: buildTask({ canceled: 'parent task was cancelled' }),
      response: buildResponse(),
    },
    expectedError: 'Reindexing task was canceled unexpectedly',
  },
  {
    title: 'the task completed without a response',
    taskResult: { completed: true, task: buildTask() },
    expectedError: 'Reindexing task completed without a response',
  },
  {
    title: 'the task timed out',
    taskResult: {
      completed: true,
      task: buildTask(),
      response: buildResponse({ timedOut: true }),
    },
    expectedError: 'Reindexing timed out',
  },
];

// Stateful only: seeds the `.kibana` and `.tasks` system indices directly, not allowed on serverless.
apiTest.describe(
  'Reindex service API - failed reindex task',
  { tag: tags.stateful.classic },
  () => {
    let adminCredentials: RoleApiCredentials;
    let headers: Record<string, string>;
    let sysEsClient: EsClient;

    apiTest.beforeAll(async ({ requestAuth, config, esClient }) => {
      adminCredentials = await requestAuth.getApiKey('admin');
      headers = { ...COMMON_HEADERS, ...adminCredentials.apiKeyHeader };
      sysEsClient = await createSystemIndicesEsClient(esClient, config);

      await cleanupReindexOperationsForIndices(sysEsClient, [SOURCE_INDEX]);
      await deleteTaskResult(sysEsClient, TASK_ID);
      await cleanupIndices(esClient, [SOURCE_INDEX, REINDEXED_INDEX]);
    });

    apiTest.beforeEach(async ({ esClient }) => {
      await loadDummydata(esClient, SOURCE_INDEX);

      // Reproduce the cluster state of an operation waiting on its `_reindex` task: the source index
      // is write-blocked and the (still empty) destination index exists.
      await esClient.indices.putSettings({
        index: SOURCE_INDEX,
        settings: { blocks: { write: true } },
      });
      await esClient.indices.create({ index: REINDEXED_INDEX });
    });

    apiTest.afterEach(async ({ esClient }) => {
      await cleanupReindexOperationsForIndices(sysEsClient, [SOURCE_INDEX]);
      await deleteTaskResult(sysEsClient, TASK_ID);
      await cleanupIndices(esClient, [SOURCE_INDEX, REINDEXED_INDEX]);
    });

    apiTest.afterAll(async () => {
      await sysEsClient.close();
    });

    for (const { title, taskResult, expectedError } of FAILED_TASK_CASES) {
      apiTest(
        `fails the operation and keeps the source index when ${title}`,
        async ({ apiClient, esClient }) => {
          await createTaskResult(sysEsClient, TASK_ID, taskResult);
          await createPausedReindexOperation(sysEsClient, {
            indexName: SOURCE_INDEX,
            newIndexName: REINDEXED_INDEX,
            lastCompletedStep: ReindexStep.reindexStarted,
            reindexTaskId: TASK_ID,
          });

          // Resuming stores credentials so the worker polls the seeded task result.
          const response = await apiClient.post(API_BASE_PATH, {
            headers,
            body: {
              indexName: SOURCE_INDEX,
              newIndexName: REINDEXED_INDEX,
              reindexOptions: { deleteOldIndex: true },
            },
          });
          expect(response).toHaveStatusCode(200);
          expect(response.body.status).toBe(ReindexStatus.inProgress);

          const lastState = await waitForReindexToComplete(apiClient, headers, SOURCE_INDEX);
          expect(lastState.status).toBe(ReindexStatus.failed);
          expect(lastState.lastCompletedStep).toBe(ReindexStep.reindexStarted);
          expect(lastState.errorMessage).toContain(expectedError);

          // The source index was neither deleted nor replaced by an alias, and keeps its documents.
          const { indices, aliases } = await esClient.indices.resolveIndex({ name: SOURCE_INDEX });
          expect(indices.map(({ name }) => name)).toStrictEqual([SOURCE_INDEX]);
          expect(aliases).toHaveLength(0);
          expect((await esClient.count({ index: SOURCE_INDEX })).count).toBe(3);

          // Cleanup lifted the write block and removed the empty destination index.
          const settings = await esClient.indices.getSettings({
            index: SOURCE_INDEX,
            flat_settings: true,
          });
          expect(settings[SOURCE_INDEX].settings?.['index.blocks.write']).toBe('false');
          expect(await esClient.indices.exists({ index: REINDEXED_INDEX })).toBe(false);
        }
      );
    }
  }
);

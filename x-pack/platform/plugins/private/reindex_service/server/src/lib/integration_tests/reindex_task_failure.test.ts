/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as delay } from 'timers/promises';
import type { Client } from '@elastic/elasticsearch';
import type { TasksGetResponse } from '@elastic/elasticsearch/lib/api/types';
import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { createTestServers } from '@kbn/core-test-helpers-kbn-server';
import type { TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { ReindexStatus, Version } from '@kbn/upgrade-assistant-pkg-common';
import { getRollupJobByIndexName } from '@kbn/upgrade-assistant-pkg-server';
import { ReindexStep } from '../../../../common';
import type { ReindexSavedObject } from '../types';
import { reindexActionsFactory } from '../reindex_actions';
import type { ReindexService } from '../reindex_service';
import { reindexServiceFactory } from '../reindex_service';

const SOURCE_INDEX = 'reindex-task-failure-source';
const NEW_INDEX = `reindexed-v9-${SOURCE_INDEX}`;
const DOC_COUNT = 3;

type FailureInjector = (completedTask: TasksGetResponse) => TasksGetResponse;

// Each injector derives a failed outcome from the real completed `_reindex` task result.
const FAILED_TASK_CASES: Array<{ title: string; inject: FailureInjector; expectedError: string }> =
  [
    {
      // How Elasticsearch stores a catastrophic failure: an `error` and no `response`.
      title: 'the task completed with a top-level error',
      inject: ({ response, ...completedTask }) => ({
        ...completedTask,
        error: { type: 'circuit_breaking_exception', reason: '[parent] Data too large' },
      }),
      expectedError: 'Reindexing failed',
    },
    {
      // The REST cancel API always records "by user request", so another reason only comes from
      // internal callers.
      title: 'the task was cancelled for a reason other than a user request',
      inject: (completedTask) => ({
        ...completedTask,
        task: {
          ...completedTask.task,
          status: { ...completedTask.task.status, canceled: 'by internal request' },
        },
      }),
      expectedError: 'Reindexing task was canceled unexpectedly',
    },
    {
      title: 'the task completed without a response',
      inject: ({ response, ...completedTask }) => completedTask,
      expectedError: 'Reindexing task completed without a response',
    },
    {
      title: 'the task timed out',
      inject: (completedTask) => ({
        ...completedTask,
        response: { ...completedTask.response, timed_out: true },
      }),
      expectedError: 'Reindexing timed out',
    },
  ];

/** Backs the reindex operation saved object with an in-memory store. */
const createSavedObjectsClient = () => {
  const savedObjectsClient = savedObjectsClientMock.create();
  let version = 0;

  savedObjectsClient.create.mockImplementation(async (type, attributes) => ({
    id: 'reindex-op',
    type,
    attributes,
    references: [],
    version: String(++version),
  }));
  savedObjectsClient.update.mockImplementation(async (type, id, attributes) => ({
    id,
    type,
    attributes,
    references: [],
    version: String(++version),
  }));

  return savedObjectsClient;
};

const waitForTaskToComplete = async (esClient: Client, taskId: string) => {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const taskResponse = await esClient.tasks.get({ task_id: taskId });
    if (taskResponse.completed) {
      return taskResponse;
    }
    await delay(500);
  }
  throw new Error(`Reindex task ${taskId} did not complete`);
};

describe('reindex service with a failed reindex task', () => {
  let esServer: TestElasticsearchUtils;
  let esClient: Client;
  let service: ReindexService;
  let actions: ReturnType<typeof reindexActionsFactory>;

  /** Runs the real state machine until the `_reindex` task is started and has finished. */
  const startReindex = async () => {
    let reindexOp: ReindexSavedObject = await actions.createReindexOp({
      indexName: SOURCE_INDEX,
      newIndexName: NEW_INDEX,
      reindexOptions: { deleteOldIndex: true },
    });

    while (reindexOp.attributes.lastCompletedStep < ReindexStep.reindexStarted) {
      reindexOp = await service.processNextStep(reindexOp);
      expect(reindexOp.attributes.errorMessage).toBeNull();
    }

    const { reindexTaskId } = reindexOp.attributes;
    if (!reindexTaskId) {
      throw new Error('Reindex task was not started');
    }

    return { reindexOp, completedTask: await waitForTaskToComplete(esClient, reindexTaskId) };
  };

  beforeAll(async () => {
    const { startES } = createTestServers({ adjustTimeout: jest.setTimeout });
    esServer = await startES();
    esClient = esServer.es.getClient();

    const log = loggingSystemMock.createLogger();
    const version = new Version();
    version.setup('9.0.0');
    actions = reindexActionsFactory(
      createSavedObjectsClient(),
      esClient,
      log,
      getRollupJobByIndexName,
      false
    );
    service = reindexServiceFactory(esClient, actions, log, licensingMock.createStart(), version);
  });

  afterAll(async () => {
    await esClient?.close();
    await esServer?.stop();
  });

  beforeEach(async () => {
    await esClient.bulk({
      index: SOURCE_INDEX,
      refresh: 'wait_for',
      operations: Array.from({ length: DOC_COUNT }, (_, id) => [{ index: {} }, { id }]).flat(),
    });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await esClient.indices.delete(
      { index: [SOURCE_INDEX, NEW_INDEX], ignore_unavailable: true },
      { ignore: [404] }
    );
  });

  it('accepts the result of a successful reindex task', async () => {
    const { reindexOp } = await startReindex();

    const updatedOp = await service.processNextStep(reindexOp);

    expect(updatedOp.attributes.errorMessage).toBeNull();
    expect(updatedOp.attributes.lastCompletedStep).toBe(ReindexStep.reindexCompleted);
    expect((await esClient.count({ index: NEW_INDEX })).count).toBe(DOC_COUNT);
  });

  it.each(FAILED_TASK_CASES)(
    'fails the operation and rolls back when $title',
    async ({ inject, expectedError }) => {
      const { reindexOp, completedTask } = await startReindex();
      jest.spyOn(esClient.tasks, 'get').mockResolvedValueOnce(inject(completedTask));

      const updatedOp = await service.processNextStep(reindexOp);

      expect(updatedOp.attributes.status).toBe(ReindexStatus.failed);
      expect(updatedOp.attributes.lastCompletedStep).toBe(ReindexStep.reindexStarted);
      expect(updatedOp.attributes.errorMessage).toContain(expectedError);

      // The source index is still a concrete, writable index with all of its documents...
      const { indices, aliases } = await esClient.indices.resolveIndex({ name: SOURCE_INDEX });
      expect(indices.map(({ name }) => name)).toEqual([SOURCE_INDEX]);
      expect(aliases).toHaveLength(0);
      expect((await esClient.count({ index: SOURCE_INDEX })).count).toBe(DOC_COUNT);
      const settings = await esClient.indices.getSettings({
        index: SOURCE_INDEX,
        flat_settings: true,
      });
      expect(settings[SOURCE_INDEX].settings?.['index.blocks.write']).toBe('false');

      // ...and the new index was removed.
      expect(await esClient.indices.exists({ index: NEW_INDEX })).toBe(false);
    }
  );
});

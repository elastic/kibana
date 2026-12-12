/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidV4 } from 'uuid';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { TestElasticsearchUtils, TestKibanaUtils } from '@kbn/core-test-helpers-kbn-server';
import type { ConcreteTaskInstance } from '../task';
import { TaskPriority, TaskStatus } from '../task';
import type { TaskClaimingOpts } from '../queries/task_claiming';
import { claimSort, getClaimSort } from '../queries/mark_available_tasks_as_claimed';
import { taskMappings } from '../saved_objects/mappings';
import type { TaskTypeDictionary } from '../task_type_dictionary';
import { TaskManagerPlugin, type TaskManagerStartContract } from '../plugin';
import { injectTaskBulk, setupTestServers, retry } from './lib';

const POLLING_INTERVAL = 1000;
const MINUTE = 60_000;
const STANDARD_TYPE = '_agingStandardType';
const DEFERRABLE_TYPE = '_agingDeferrableType';
const MAINTENANCE_TYPE = '_agingMaintenanceType';
const USER_INTERACTIVE_TYPE = '_agingUserInteractiveType';
const CLAIM_SORT_INDEX = 'task-manager-claim-sort-test';

const mockRanTaskIds: string[] = [];
const mockCreateTaskRunner = ({ taskInstance }: { taskInstance: ConcreteTaskInstance }) => ({
  run: async () => {
    mockRanTaskIds.push(taskInstance.id);
    return { state: {} };
  },
});
const mockTaskTypes = {
  [STANDARD_TYPE]: { title: 'Standard', createTaskRunner: mockCreateTaskRunner },
  [DEFERRABLE_TYPE]: {
    title: 'Deferrable',
    priority: TaskPriority.Deferrable,
    createTaskRunner: mockCreateTaskRunner,
  },
  [MAINTENANCE_TYPE]: {
    title: 'Maintenance',
    priority: TaskPriority.Maintenance,
    createTaskRunner: mockCreateTaskRunner,
  },
  [USER_INTERACTIVE_TYPE]: {
    title: 'User interactive',
    priority: TaskPriority.UserInteractive,
    createTaskRunner: mockCreateTaskRunner,
  },
};

let mockDefinitions: TaskTypeDictionary | undefined;
jest.mock('../queries/task_claiming', () => {
  const actual = jest.requireActual('../queries/task_claiming');
  return {
    ...actual,
    TaskClaiming: jest.fn().mockImplementation((opts: TaskClaimingOpts) => {
      opts.definitions.registerTaskDefinitions(mockTaskTypes);
      mockDefinitions = opts.definitions;
      return new actual.TaskClaiming(opts);
    }),
  };
});

const taskManagerStartSpy = jest.spyOn(TaskManagerPlugin.prototype, 'start');

const createTask = (
  overrides: Pick<ConcreteTaskInstance, 'id' | 'taskType' | 'runAt'> & Partial<ConcreteTaskInstance>
): ConcreteTaskInstance => ({
  params: {},
  state: {},
  enabled: true,
  scheduledAt: overrides.runAt,
  attempts: 0,
  status: TaskStatus.Idle,
  startedAt: null,
  retryAt: null,
  ownerId: null,
  ...overrides,
});

describe('priority aging', () => {
  let esServer: TestElasticsearchUtils;
  let kibanaServer: TestKibanaUtils;
  let taskManagerPlugin: TaskManagerStartContract;

  beforeAll(async () => {
    const setupResult = await setupTestServers({
      xpack: {
        // This test finishes before the SLO plugin's startup resource installer does;
        // disabled so it does not keep retrying (and logging) after the servers stop.
        slo: { enabled: false },
        task_manager: {
          // the smallest pool, so a modest backlog of Standard tasks keeps it full
          capacity: 5,
          poll_interval: POLLING_INTERVAL,
          unsafe: {
            // keep every other task type out of the way
            exclude_task_types: ['[A-Za-z]*'],
          },
        },
      },
    });
    esServer = setupResult.esServer;
    kibanaServer = setupResult.kibanaServer;

    expect(taskManagerStartSpy).toHaveBeenCalledTimes(1);
    taskManagerPlugin = taskManagerStartSpy.mock.results[0].value;
  });

  afterAll(async () => {
    if (kibanaServer) {
      await kibanaServer.stop();
    }
    if (esServer) {
      await esServer.stop();
    }
  });

  // The claim query sorts in a Painless script and the claimer re-sorts the hits in memory with
  // claimSort(). Both must agree, or a task Elasticsearch returns first is not run first.
  it('sorts claim candidates in Elasticsearch the same way claimSort() does', async () => {
    const definitions = mockDefinitions;
    if (!definitions) {
      throw new Error('Task definitions were not captured');
    }

    const now = Date.now();
    const ago = (ms: number) => new Date(now - ms);
    const task = (
      id: string,
      taskType: string,
      overdueMs: number,
      overrides: Partial<ConcreteTaskInstance> = {}
    ) => createTask({ id, taskType, runAt: ago(overdueMs), ...overrides });

    // Listed in the order they must be claimed.
    const tasksInClaimOrder = [
      // UserInteractive keeps its own tier, ahead of older aged tasks
      task('user-interactive-1h', USER_INTERACTIVE_TYPE, 60 * MINUTE),
      // the aged band, oldest due time first, whatever the stored priority
      task('standard-3h', STANDARD_TYPE, 3 * 60 * MINUTE),
      task('maintenance-45m', MAINTENANCE_TYPE, 45 * MINUTE),
      task('maintenance-retry-31m', MAINTENANCE_TYPE, MINUTE, { retryAt: ago(31 * MINUTE) }),
      task('instance-deferrable-12m', STANDARD_TYPE, 12 * MINUTE, {
        priority: TaskPriority.Deferrable,
      }),
      task('deferrable-11m', DEFERRABLE_TYPE, 11 * MINUTE),
      task('standard-5m', STANDARD_TYPE, 5 * MINUTE),
      // not aged yet: stored priority, then oldest due time first
      task('standard-1m', STANDARD_TYPE, MINUTE),
      task('deferrable-9m', DEFERRABLE_TYPE, 9 * MINUTE),
      task('maintenance-29m', MAINTENANCE_TYPE, 29 * MINUTE),
      task('maintenance-retry-1m', MAINTENANCE_TYPE, 2 * 60 * MINUTE, { retryAt: ago(MINUTE) }),
    ];
    const expectedIds = tasksInClaimOrder.map(({ id }) => id);
    const shuffledTasks = [...tasksInClaimOrder].reverse();

    // the test cluster's superuser client; Kibana's internal user cannot create this index
    const esClient: ElasticsearchClient = esServer.es.getClient();
    await esClient.indices.create({
      index: CLAIM_SORT_INDEX,
      mappings: { properties: { type: { type: 'keyword' }, task: taskMappings } },
    });

    try {
      await esClient.bulk({
        index: CLAIM_SORT_INDEX,
        refresh: true,
        operations: shuffledTasks.flatMap(({ id, ...taskFields }) => [
          { create: { _id: id } },
          { type: 'task', task: taskFields },
        ]),
      });

      const { hits } = await esClient.search({
        index: CLAIM_SORT_INDEX,
        size: shuffledTasks.length,
        _source: false,
        query: { term: { type: 'task' } },
        sort: getClaimSort(definitions),
      });

      expect(hits.hits.map(({ _id }) => _id)).toEqual(expectedIds);
      expect(claimSort(definitions, shuffledTasks).map(({ id }) => id)).toEqual(expectedIds);
    } finally {
      await esClient.indices.delete({ index: CLAIM_SORT_INDEX });
    }
  });

  it('runs an aged maintenance task while standard tasks keep the pool full', async () => {
    const esClient = kibanaServer.coreStart.elasticsearch.client.asInternalUser;

    // Far more due Standard tasks than one claim cycle can fetch, rescheduled every second, so
    // a Maintenance task at its stored priority is never among the claim candidates.
    const standardTaskIds = Array.from({ length: 100 }, () => uuidV4());
    await injectTaskBulk(
      esClient,
      standardTaskIds.map((id) =>
        createTask({
          id,
          taskType: STANDARD_TYPE,
          runAt: new Date(),
          schedule: { interval: '1s' },
        })
      )
    );
    await retry(async () => {
      expect(mockRanTaskIds.length).toBeGreaterThanOrEqual(20);
    });

    const agedTaskId = uuidV4();
    const freshTaskId = uuidV4();
    await injectTaskBulk(esClient, [
      createTask({
        id: agedTaskId,
        taskType: MAINTENANCE_TYPE,
        runAt: new Date(Date.now() - 31 * MINUTE),
      }),
      createTask({
        id: freshTaskId,
        taskType: MAINTENANCE_TYPE,
        runAt: new Date(Date.now() - MINUTE),
      }),
    ]);

    await retry(async () => {
      expect(mockRanTaskIds).toContain(agedTaskId);
    });

    // give the fresh task several more claim cycles to (wrongly) get picked up
    await new Promise((resolve) => setTimeout(resolve, POLLING_INTERVAL * 5));

    expect(mockRanTaskIds).not.toContain(freshTaskId);
    const freshTask = await taskManagerPlugin.get(freshTaskId);
    expect(freshTask.status).toBe(TaskStatus.Idle);
    expect(freshTask.attempts).toBe(0);
  });
});

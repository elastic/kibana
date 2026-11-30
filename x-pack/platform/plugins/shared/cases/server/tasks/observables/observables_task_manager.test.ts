/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsFindResponse } from '@kbn/core/server';
import { coreMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import { serializerMock } from '@kbn/core-saved-objects-base-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { isUnrecoverableError } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { usageCollectionPluginMock } from '@kbn/usage-collection-plugin/server/mocks';
import { CASE_OBSERVABLE_SAVED_OBJECT, CASE_SAVED_OBJECT } from '../../../common/constants';
import { CASES_OBSERVABLES_DELETE_TASK_TYPE } from './constants';
import { ObservablesTaskManager } from './observables_task_manager';

const NAMESPACE = 'space-1';
const CASE_IDS = ['case-1', 'case-2'];
const TASK_ID = 'task-1';
const EXECUTION_ID = 'execution-1';

const findResponse = (ids: string[]): SavedObjectsFindResponse => ({
  saved_objects: ids.map((id) => ({
    id,
    type: CASE_OBSERVABLE_SAVED_OBJECT,
    attributes: {},
    references: [],
    score: 1,
  })),
  total: ids.length,
  per_page: 1_000,
  page: 1,
});

describe('ObservablesTaskManager', () => {
  const logger = loggerMock.create();
  const taskManagerSetup = taskManagerMock.createSetup();
  const taskManagerStart = taskManagerMock.createStart();
  const usageCollection = usageCollectionPluginMock.createSetupContract();
  const core = coreMock.createStart();
  const internalClient = savedObjectsClientMock.create();
  const scopedClient = savedObjectsClientMock.create();

  const createManager = () => new ObservablesTaskManager(taskManagerSetup, logger, usageCollection);

  const getUsageCounter = () => {
    const [{ value: usageCounter }] = usageCollection.createUsageCounter.mock.results;
    return usageCounter;
  };

  const runTask = ({
    attempts = 1,
    params = { caseIds: CASE_IDS, namespace: NAMESPACE },
    signal = new AbortController().signal,
  }: {
    attempts?: number;
    params?: Record<string, string | string[]>;
    signal?: AbortSignal;
  } = {}) => {
    const [[definitions]] = taskManagerSetup.registerTaskDefinitions.mock.calls;
    const { run } = definitions[CASES_OBSERVABLES_DELETE_TASK_TYPE].createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: taskManagerMock.createTask({ id: TASK_ID, attempts, params }),
        signal,
        executionUuid: EXECUTION_ID,
      })
    );
    return run();
  };

  beforeEach(() => {
    jest.clearAllMocks();

    core.savedObjects.getUnsafeInternalClient.mockReturnValue(internalClient);
    core.savedObjects.createSerializer.mockReturnValue(serializerMock.create());
    internalClient.asScopedToNamespace.mockReturnValue(scopedClient);
    scopedClient.find.mockResolvedValue(findResponse(['observable-1', 'observable-2']));
    scopedClient.bulkDelete.mockImplementation(async (objects) => ({
      statuses: objects.map(({ id, type }) => ({ id, type, success: true })),
    }));
    taskManagerStart.schedule.mockResolvedValue(taskManagerMock.createTask({ id: TASK_ID }));
  });

  it('registers the delete task on the cases child logger, with three attempts', () => {
    createManager();

    expect(logger.get).toHaveBeenCalledWith('observables_delete_task');
    expect(usageCollection.createUsageCounter).toHaveBeenCalledWith('CasesObservables');
    expect(taskManagerSetup.registerTaskDefinitions).toHaveBeenCalledWith({
      [CASES_OBSERVABLES_DELETE_TASK_TYPE]: expect.objectContaining({
        title: 'Cases observables delete',
        timeout: '30m',
        maxAttempts: 3,
      }),
    });
  });

  describe('scheduleDeleteForCases', () => {
    it('schedules one task with the cases and their space, and logs its id', async () => {
      const manager = createManager();
      manager.start(core, taskManagerStart);

      await manager.scheduleDeleteForCases({ caseIds: CASE_IDS, namespace: NAMESPACE });

      expect(taskManagerStart.schedule).toHaveBeenCalledWith({
        taskType: CASES_OBSERVABLES_DELETE_TASK_TYPE,
        params: { caseIds: CASE_IDS, namespace: NAMESPACE },
        state: {},
        scope: ['cases'],
      });
      expect(logger.debug).toHaveBeenCalledWith(
        '[space-1] Scheduled task task-1 to delete the observables of deleted cases [case-1, case-2]',
        { taskId: TASK_ID, namespace: NAMESPACE, caseIds: CASE_IDS }
      );
    });

    it('rejects before start, so the caller deletes the objects itself', async () => {
      const manager = createManager();

      await expect(
        manager.scheduleDeleteForCases({ caseIds: CASE_IDS, namespace: NAMESPACE })
      ).rejects.toThrow('Task Manager has not started');
      expect(taskManagerStart.schedule).not.toHaveBeenCalled();
    });
  });

  describe('run', () => {
    it("deletes the cases' objects in their space with the internal client", async () => {
      createManager().start(core, taskManagerStart);

      await runTask();

      expect(core.savedObjects.getUnsafeInternalClient).toHaveBeenCalledWith({
        includedHiddenTypes: [CASE_OBSERVABLE_SAVED_OBJECT],
      });
      expect(internalClient.asScopedToNamespace).toHaveBeenCalledWith(NAMESPACE);
      expect(scopedClient.find).toHaveBeenCalledWith({
        type: CASE_OBSERVABLE_SAVED_OBJECT,
        hasReference: CASE_IDS.map((id) => ({ type: CASE_SAVED_OBJECT, id })),
        hasReferenceOperator: 'OR',
        perPage: 1_000,
        fields: ['type_key'],
      });
      // The internal client's spaces extension cannot check the spaces a search names.
      expect(scopedClient.search).not.toHaveBeenCalled();
      expect(scopedClient.bulkDelete).toHaveBeenCalledWith(
        [
          { type: CASE_OBSERVABLE_SAVED_OBJECT, id: 'observable-1' },
          { type: CASE_OBSERVABLE_SAVED_OBJECT, id: 'observable-2' },
        ],
        { refresh: 'wait_for' }
      );
      expect(internalClient.bulkDelete).not.toHaveBeenCalled();
    });

    it('logs the start and the outcome of the run with its execution id, and counts it', async () => {
      createManager().start(core, taskManagerStart);

      await runTask({ attempts: 2 });

      const meta = {
        taskId: TASK_ID,
        executionId: EXECUTION_ID,
        namespace: NAMESPACE,
        caseIds: CASE_IDS,
        attempts: 2,
      };
      expect(logger.info).toHaveBeenCalledTimes(2);
      expect(logger.info).toHaveBeenNthCalledWith(
        1,
        '[space-1] Deleting the observables of deleted cases [case-1, case-2]',
        meta
      );
      expect(logger.info).toHaveBeenNthCalledWith(
        2,
        '[space-1] Deleted 2 observables of deleted cases [case-1, case-2]',
        { ...meta, deleted: 2, durationMs: expect.any(Number) }
      );
      expect(getUsageCounter().incrementCounter).toHaveBeenCalledWith({
        counterName: 'observablesDeleteTaskSuccess',
        incrementBy: 1,
      });
      expect(logger.error).not.toHaveBeenCalled();
    });

    /**
     * FAILURE SCENARIO: A run of the delete task fails before the last attempt
     * Symptom: Observables of deleted cases stay in `.kibana_alerting_cases` until a later attempt
     * Log signature: `[space-1] Failed to delete the observables of deleted cases [case-1, case-2] on attempt 1 of 3, Task Manager will retry: Error: es down`
     * Trigger: Elasticsearch fails a find or a bulk delete, or the run times out
     * Recovery: Task Manager runs the task again; ids already gone are not an error
     */
    it('logs an error, counts the failure and rejects so Task Manager retries', async () => {
      createManager().start(core, taskManagerStart);
      const error = new Error('es down');
      scopedClient.find.mockRejectedValue(error);

      await expect(runTask({ attempts: 1 })).rejects.toBe(error);

      expect(logger.error).toHaveBeenCalledWith(
        '[space-1] Failed to delete the observables of deleted cases [case-1, case-2] on attempt 1 of 3, Task Manager will retry: Error: es down',
        {
          taskId: TASK_ID,
          executionId: EXECUTION_ID,
          namespace: NAMESPACE,
          caseIds: CASE_IDS,
          attempts: 1,
          durationMs: expect.any(Number),
          error,
        }
      );
      expect(getUsageCounter().incrementCounter).toHaveBeenCalledTimes(1);
      expect(getUsageCounter().incrementCounter).toHaveBeenCalledWith({
        counterName: 'observablesDeleteTaskError',
        incrementBy: 1,
      });
    });

    /**
     * FAILURE SCENARIO: The last attempt of the delete task fails
     * Symptom: Observables of deleted cases stay in `.kibana_alerting_cases` for good
     * Log signature: `[space-1] Failed to delete the observables of deleted cases [case-1, case-2] on the last of 3 attempts, so they stay in the index: Error: es down`
     * Trigger: Every attempt failed; Task Manager deletes the task document after the last one
     * Recovery: None yet; the orphaned objects are invisible, because their case is gone
     */
    it('says the objects stay in the index and counts the last attempt when it fails', async () => {
      createManager().start(core, taskManagerStart);
      const error = new Error('es down');
      scopedClient.find.mockRejectedValue(error);

      await expect(runTask({ attempts: 3 })).rejects.toBe(error);

      expect(logger.error).toHaveBeenCalledWith(
        '[space-1] Failed to delete the observables of deleted cases [case-1, case-2] on the last of 3 attempts, so they stay in the index: Error: es down',
        expect.objectContaining({ executionId: EXECUTION_ID, attempts: 3, error })
      );
      expect(getUsageCounter().incrementCounter).toHaveBeenCalledTimes(2);
      expect(getUsageCounter().incrementCounter).toHaveBeenCalledWith({
        counterName: 'observablesDeleteTaskError',
        incrementBy: 1,
      });
      expect(getUsageCounter().incrementCounter).toHaveBeenCalledWith({
        counterName: 'observablesDeleteTaskLastAttemptError',
        incrementBy: 1,
      });
    });

    it('stops between pages and rejects when Task Manager aborts the run', async () => {
      createManager().start(core, taskManagerStart);
      const controller = new AbortController();
      scopedClient.find.mockResolvedValue(
        findResponse(Array.from({ length: 1_000 }, (_, index) => `observable-${index}`))
      );
      scopedClient.bulkDelete.mockImplementationOnce(async (objects) => {
        controller.abort();
        return { statuses: objects.map(({ id, type }) => ({ id, type, success: true })) };
      });

      await expect(runTask({ signal: controller.signal })).rejects.toMatchObject({
        name: 'AbortError',
      });

      expect(scopedClient.find).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('on attempt 1 of 3, Task Manager will retry'),
        expect.objectContaining({ executionId: EXECUTION_ID })
      );
    });

    it('logs an error and rejects when it runs before start', async () => {
      createManager();

      await expect(runTask()).rejects.toThrow('The cases observables tasks have not started');
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('[space-1] Failed to delete the observables'),
        expect.objectContaining({ executionId: EXECUTION_ID, error: expect.any(Error) })
      );
    });

    /**
     * FAILURE SCENARIO: The delete task has params it cannot use
     * Symptom: Observables of the deleted cases stay in `.kibana_alerting_cases`
     * Log signature: `Task task-1 has invalid params, so it will not run again: Error: [caseIds]: array size is [0], but cannot be smaller than [1]`
     * Trigger: A task document written by another version, or edited by hand
     * Recovery: None; retrying cannot fix the params, so the task does not run again
     */
    it('logs an error and fails for good on invalid params', async () => {
      createManager().start(core, taskManagerStart);

      const failure = await runTask({ params: { caseIds: [], namespace: NAMESPACE } }).then(
        () => undefined,
        (error: Error) => error
      );

      expect(failure).toBeInstanceOf(Error);
      expect(failure != null && isUnrecoverableError(failure)).toBe(true);
      expect(logger.error).toHaveBeenCalledWith(
        'Task task-1 has invalid params, so it will not run again: Error: [caseIds]: array size is [0], but cannot be smaller than [1]',
        { taskId: TASK_ID, executionId: EXECUTION_ID, error: failure }
      );
      expect(scopedClient.find).not.toHaveBeenCalled();
    });
  });
});

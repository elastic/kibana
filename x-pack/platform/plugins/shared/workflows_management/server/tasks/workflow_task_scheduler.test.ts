/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { SavedObjectError } from '@kbn/core-saved-objects-common';
import type {
  ConcreteTaskInstance,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import type { EsWorkflow } from '@kbn/workflows';
import { WorkflowTaskScheduler } from './workflow_task_scheduler';

type FetchReturn = Awaited<ReturnType<TaskManagerStartContract['fetch']>>;

const makeTaskInstance = (
  id: string,
  overrides: Partial<ConcreteTaskInstance> = {}
): ConcreteTaskInstance =>
  ({
    id,
    scheduledAt: new Date('2030-01-01T00:00:00.000Z'),
    ...overrides,
  }) as unknown as ConcreteTaskInstance;

const makeFetchResult = (ids: string[]): FetchReturn =>
  ({ docs: ids.map((id) => ({ id })), versionMap: new Map() }) as unknown as FetchReturn;

const makeBulkError = (id: string, statusCode: number, message: string) => ({
  id,
  type: 'task',
  error: { statusCode, message } as unknown as SavedObjectError,
});

const makeBulkRemoveStatus = (
  workflowId: string,
  success: boolean,
  statusCode?: number,
  message?: string
) => ({
  id: `workflow:${workflowId}:scheduled`,
  type: 'task',
  success,
  ...(success || statusCode === undefined
    ? {}
    : { error: { statusCode, message: message ?? '' } as unknown as SavedObjectError }),
});

const mockLogger: Logger = {
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  fatal: jest.fn(),
  trace: jest.fn(),
  isLevelEnabled: jest.fn(),
  get: jest.fn(),
} as any;

const makeMockTaskManager = (
  overrides?: Partial<TaskManagerStartContract>
): jest.Mocked<TaskManagerStartContract> =>
  ({
    schedule: jest.fn().mockResolvedValue(makeTaskInstance('test-task-id')),
    get: jest.fn().mockResolvedValue(makeTaskInstance('test-task-id')),
    fetch: jest.fn().mockResolvedValue(makeFetchResult([])),
    // Every task exists unless a test says otherwise.
    bulkGet: jest
      .fn()
      .mockImplementation(async (ids: string[]) => ids.map((id) => ({ tag: 'ok', value: { id } }))),
    bulkRemove: jest.fn().mockResolvedValue({ statuses: [] }),
    removeIfExists: jest.fn().mockResolvedValue(undefined),
    bulkUpdateSchedules: jest.fn().mockResolvedValue({ tasks: [], errors: [] }),
    ...overrides,
  }) as any;

const mockRequest = {} as KibanaRequest;

const makeWorkflow = (overrides?: Partial<EsWorkflow>): EsWorkflow => ({
  id: 'test-workflow',
  name: 'Test Workflow',
  enabled: true,
  tags: [],
  definition: {
    triggers: [{ type: 'scheduled', with: { every: '30s' } }],
    steps: [],
    name: 'Test Workflow',
    enabled: false,
    version: '1',
  },
  yaml: '',
  createdBy: 'test-user',
  lastUpdatedBy: 'test-user',
  scheduledRevision: 'saved-revision',
  valid: true,
  deleted_at: null,
  createdAt: new Date(),
  lastUpdatedAt: new Date(),
  ...overrides,
});

describe('WorkflowTaskScheduler', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('scheduleWorkflowTasks', () => {
    it('schedules a task for each scheduled trigger and returns task IDs', async () => {
      const mockTm = makeMockTaskManager();
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      const result = await scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest);

      expect(result).toEqual(['test-task-id']);
      expect(mockTm.schedule).toHaveBeenCalledTimes(1);
      expect(mockTm.schedule).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'workflow:test-workflow:scheduled',
          taskType: 'workflow:scheduled',
          params: {
            workflowId: 'test-workflow',
            spaceId: 'default',
            triggerType: 'scheduled',
            scheduledRevision: 'saved-revision',
          },
        }),
        { request: mockRequest }
      );
    });

    it('returns empty array when workflow has no scheduled triggers', async () => {
      const mockTm = makeMockTaskManager();
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      const result = await scheduler.scheduleWorkflowTasks(
        makeWorkflow({
          definition: {
            triggers: [{ type: 'manual' }],
            steps: [],
            name: 'Manual',
            enabled: true,
            version: '1',
          },
        }),
        'default',
        mockRequest
      );

      expect(result).toEqual([]);
      expect(mockTm.schedule).not.toHaveBeenCalled();
    });

    it('returns empty array when definition has no triggers', async () => {
      const mockTm = makeMockTaskManager();
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      const result = await scheduler.scheduleWorkflowTasks(
        makeWorkflow({ definition: undefined }),
        'default',
        mockRequest
      );

      expect(result).toEqual([]);
      expect(mockTm.schedule).not.toHaveBeenCalled();
    });

    it('schedules multiple triggers and returns all task IDs', async () => {
      const mockTm = makeMockTaskManager();
      let callCount = 0;
      mockTm.schedule.mockImplementation(async () => {
        callCount++;
        return makeTaskInstance(`task-${callCount}`);
      });
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      const result = await scheduler.scheduleWorkflowTasks(
        makeWorkflow({
          definition: {
            triggers: [
              { type: 'scheduled', with: { every: '5m' } },
              { type: 'scheduled', with: { every: '1h' } },
            ],
            steps: [],
            name: 'Multi-trigger',
            enabled: true,
            version: '1',
          },
        }),
        'default',
        mockRequest
      );

      expect(result).toEqual(['task-1', 'task-2']);
      expect(mockTm.schedule).toHaveBeenCalledTimes(2);
    });

    it('propagates error from first failing trigger and stops scheduling', async () => {
      const mockTm = makeMockTaskManager();
      mockTm.schedule
        .mockResolvedValueOnce(makeTaskInstance('task-1'))
        .mockRejectedValueOnce(new Error('connection refused'));
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await expect(
        scheduler.scheduleWorkflowTasks(
          makeWorkflow({
            definition: {
              triggers: [
                { type: 'scheduled', with: { every: '5m' } },
                { type: 'scheduled', with: { every: '1h' } },
              ],
              steps: [],
              name: 'Fail',
              enabled: true,
              version: '1',
            },
          }),
          'default',
          mockRequest
        )
      ).rejects.toThrow('connection refused');

      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to schedule workflow task')
      );
    });
  });

  describe('scheduleWorkflowTask — idempotent conflict handling', () => {
    it('falls back to bulkUpdateSchedules on 409 conflict', async () => {
      const conflictError = new Error('Conflict') as Error & { statusCode: number };
      conflictError.statusCode = 409;
      const mockTm = makeMockTaskManager();
      mockTm.schedule.mockRejectedValueOnce(conflictError);
      mockTm.bulkUpdateSchedules.mockResolvedValueOnce({
        tasks: [makeTaskInstance('workflow:test-workflow:scheduled')],
        errors: [],
      });
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      const result = await scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest);

      expect(result).toEqual(['workflow:test-workflow:scheduled']);
      expect(mockTm.bulkUpdateSchedules).toHaveBeenCalledWith(
        ['workflow:test-workflow:scheduled'],
        expect.objectContaining({ interval: '30s' }),
        {
          request: mockRequest,
          regenerateApiKey: true,
          includeRunningTasks: true,
          restartFailedTasks: true,
          taskParams: {
            workflowId: 'test-workflow',
            spaceId: 'default',
            triggerType: 'scheduled',
            scheduledRevision: 'saved-revision',
          },
        }
      );
    });

    it('propagates non-409 errors from schedule', async () => {
      const serverError = new Error('Server error') as Error & { statusCode: number };
      serverError.statusCode = 500;
      const mockTm = makeMockTaskManager();
      mockTm.schedule.mockRejectedValueOnce(serverError);
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await expect(
        scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest)
      ).rejects.toThrow('Server error');
      expect(mockTm.bulkUpdateSchedules).not.toHaveBeenCalled();
    });

    it('preserves the existing task after an unresolved 409 error from bulkUpdateSchedules', async () => {
      const conflictError = new Error('Conflict') as Error & { statusCode: number };
      conflictError.statusCode = 409;
      const mockTm = makeMockTaskManager();
      mockTm.schedule.mockRejectedValueOnce(conflictError);
      mockTm.bulkUpdateSchedules.mockResolvedValueOnce({
        tasks: [],
        errors: [makeBulkError('task-1', 409, 'conflict')],
      });
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await expect(
        scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest)
      ).rejects.toThrow('conflict');
      expect(mockTm.removeIfExists).not.toHaveBeenCalled();
      expect(mockTm.schedule).toHaveBeenCalledTimes(1);
    });

    it('recreates the task after a 404 error from bulkUpdateSchedules', async () => {
      const conflictError = new Error('Conflict') as Error & { statusCode: number };
      conflictError.statusCode = 409;
      const mockTm = makeMockTaskManager();
      mockTm.schedule
        .mockRejectedValueOnce(conflictError)
        .mockResolvedValueOnce(makeTaskInstance('workflow:test-workflow:scheduled'));
      mockTm.bulkUpdateSchedules.mockResolvedValueOnce({
        tasks: [],
        errors: [makeBulkError('task-1', 404, 'not found')],
      });
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      const result = await scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest);

      expect(result).toEqual(['workflow:test-workflow:scheduled']);
      expect(mockTm.schedule).toHaveBeenCalledTimes(2);
      expect(mockTm.removeIfExists).not.toHaveBeenCalled();
    });

    it('throws on non-retriable error from bulkUpdateSchedules', async () => {
      const conflictError = new Error('Conflict') as Error & { statusCode: number };
      conflictError.statusCode = 409;
      const mockTm = makeMockTaskManager();
      mockTm.schedule.mockRejectedValueOnce(conflictError);
      mockTm.bulkUpdateSchedules.mockResolvedValueOnce({
        tasks: [],
        errors: [makeBulkError('task-1', 500, 'internal error')],
      });
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await expect(
        scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest)
      ).rejects.toThrow('Failed to refresh workflow task');
    });
  });

  describe('unscheduleWorkflowTasks', () => {
    it('removes scheduled task by id', async () => {
      const mockTm = makeMockTaskManager();
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await scheduler.unscheduleWorkflowTasks('wf-1');

      expect(mockTm.fetch).not.toHaveBeenCalled();
      expect(mockTm.bulkRemove).not.toHaveBeenCalled();
      expect(mockTm.removeIfExists).toHaveBeenCalledWith('workflow:wf-1:scheduled');
    });

    it('logs error and re-throws when removeIfExists fails', async () => {
      const mockTm = makeMockTaskManager();
      mockTm.removeIfExists.mockRejectedValueOnce(new Error('remove failed'));
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await expect(scheduler.unscheduleWorkflowTasks('wf-1')).rejects.toThrow('remove failed');
      expect(mockLogger.error).toHaveBeenCalled();
    });
  });

  describe('bulkUnscheduleWorkflowTasks', () => {
    it('bulk-removes scheduled tasks by id', async () => {
      const mockTm = makeMockTaskManager();
      mockTm.bulkRemove.mockResolvedValueOnce({
        statuses: [makeBulkRemoveStatus('wf-1', true), makeBulkRemoveStatus('wf-2', true)],
      });
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await scheduler.bulkUnscheduleWorkflowTasks(['wf-1', 'wf-2']);

      expect(mockTm.fetch).not.toHaveBeenCalled();
      expect(mockTm.bulkRemove).toHaveBeenCalledWith([
        'workflow:wf-1:scheduled',
        'workflow:wf-2:scheduled',
      ]);
    });

    it('does nothing when workflowIds is empty', async () => {
      const mockTm = makeMockTaskManager();
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await scheduler.bulkUnscheduleWorkflowTasks([]);

      expect(mockTm.bulkRemove).not.toHaveBeenCalled();
    });

    it('ignores 404 from bulkRemove', async () => {
      const mockTm = makeMockTaskManager();
      mockTm.bulkRemove.mockResolvedValueOnce({
        statuses: [makeBulkRemoveStatus('wf-1', true), makeBulkRemoveStatus('wf-2', false, 404)],
      });
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await scheduler.bulkUnscheduleWorkflowTasks(['wf-1', 'wf-2']);

      expect(mockLogger.warn).not.toHaveBeenCalled();
    });

    it('logs warnings for non-404 failures without throwing', async () => {
      const mockTm = makeMockTaskManager();
      mockTm.bulkRemove.mockResolvedValueOnce({
        statuses: [
          makeBulkRemoveStatus('wf-1', true),
          makeBulkRemoveStatus('wf-2', false, 500, 'delete failed'),
          makeBulkRemoveStatus('wf-3', false, 503, 'unavailable'),
        ],
      });
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await expect(
        scheduler.bulkUnscheduleWorkflowTasks(['wf-1', 'wf-2', 'wf-3'])
      ).resolves.toBeUndefined();

      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Failed to unschedule tasks for deleted workflow wf-2')
      );
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Failed to unschedule tasks for deleted workflow wf-3')
      );
    });

    it('logs error but does not throw when bulkRemove fails', async () => {
      const mockTm = makeMockTaskManager();
      mockTm.bulkRemove.mockRejectedValueOnce(new Error('ES unavailable'));
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await expect(scheduler.bulkUnscheduleWorkflowTasks(['wf-1'])).resolves.toBeUndefined();
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to bulk unschedule workflow tasks')
      );
    });

    describe('with a condition on each workflow', () => {
      it('removes each task conditionally instead of bulk-removing them', async () => {
        const mockTm = makeMockTaskManager();
        const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);
        const shouldRemove = jest.fn(async (id: string) => id === 'wf-1');

        await scheduler.bulkUnscheduleWorkflowTasks(['wf-1', 'wf-2'], shouldRemove);

        expect(mockTm.bulkRemove).not.toHaveBeenCalled();
        expect(mockTm.removeIfExists).toHaveBeenCalledTimes(2);
        // Task Manager runs the condition itself, right before it deletes the task.
        const conditions = mockTm.removeIfExists.mock.calls.map(([, condition]) => condition!);
        await expect(Promise.all(conditions.map((condition) => condition()))).resolves.toEqual([
          true,
          false,
        ]);
        expect(shouldRemove.mock.calls.map(([id]) => id)).toEqual(['wf-1', 'wf-2']);
      });

      describe('finding the tasks that exist', () => {
        // A page of a disable-all can hold a thousand workflows, most of them without a task.
        const taskId = (workflowId: string) => `workflow:${workflowId}:scheduled`;
        const missing = (workflowId: string) => ({
          tag: 'err',
          error: { id: taskId(workflowId), type: 'task', error: { statusCode: 404 } },
        });

        it('looks the tasks up in one batch and removes only the ones that exist', async () => {
          const mockTm = makeMockTaskManager();
          mockTm.bulkGet.mockResolvedValue([
            { tag: 'ok', value: { id: taskId('wf-1') } },
            missing('wf-2'),
            { tag: 'ok', value: { id: taskId('wf-3') } },
          ] as never);
          const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);
          const shouldRemove = jest.fn().mockResolvedValue(true);

          await scheduler.bulkUnscheduleWorkflowTasks(['wf-1', 'wf-2', 'wf-3'], shouldRemove);

          expect(mockTm.bulkGet).toHaveBeenCalledTimes(1);
          expect(mockTm.bulkGet).toHaveBeenCalledWith([
            taskId('wf-1'),
            taskId('wf-2'),
            taskId('wf-3'),
          ]);
          expect(mockTm.removeIfExists.mock.calls.map(([id]) => id)).toEqual([
            taskId('wf-1'),
            taskId('wf-3'),
          ]);
        });

        it('looks up a large page in bounded batches', async () => {
          const mockTm = makeMockTaskManager();
          const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);
          const ids = Array.from({ length: 250 }, (_, index) => `wf-${index}`);

          await scheduler.bulkUnscheduleWorkflowTasks(ids, async () => true);

          expect(mockTm.bulkGet.mock.calls.map(([batch]) => batch.length)).toEqual([100, 100, 50]);
          expect(mockTm.removeIfExists).toHaveBeenCalledTimes(250);
        });

        it('tries every task in a batch it could not look up', async () => {
          const mockTm = makeMockTaskManager();
          mockTm.bulkGet.mockRejectedValue(new Error('mget failed'));
          const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

          await scheduler.bulkUnscheduleWorkflowTasks(['wf-1', 'wf-2'], async () => true);

          expect(mockTm.removeIfExists).toHaveBeenCalledTimes(2);
          expect(mockLogger.warn).toHaveBeenCalledWith(
            expect.stringContaining('Failed to look up scheduled tasks')
          );
        });
      });

      it('keeps going and logs when one removal fails', async () => {
        const mockTm = makeMockTaskManager();
        mockTm.removeIfExists
          .mockRejectedValueOnce(new Error('delete failed'))
          .mockResolvedValueOnce(undefined);
        const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

        await expect(
          scheduler.bulkUnscheduleWorkflowTasks(['wf-1', 'wf-2'], async () => true)
        ).resolves.toBeUndefined();

        expect(mockTm.removeIfExists).toHaveBeenCalledTimes(2);
        expect(mockLogger.warn).toHaveBeenCalledWith(
          expect.stringContaining('Failed to unschedule tasks for deleted workflow wf-1')
        );
      });
    });
  });

  describe('updateWorkflowTasks', () => {
    it('delegates to scheduleWorkflowTasks without deleting first (idempotent)', async () => {
      const mockTm = makeMockTaskManager();
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await scheduler.updateWorkflowTasks(makeWorkflow(), 'default', mockRequest);

      expect(mockTm.fetch).not.toHaveBeenCalled();
      expect(mockTm.removeIfExists).not.toHaveBeenCalled();
      expect(mockTm.schedule).toHaveBeenCalledTimes(1);
    });
  });

  describe('logging', () => {
    it('logs RRule scheduling details with readable format', async () => {
      const mockTm = makeMockTaskManager();
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await scheduler.scheduleWorkflowTasks(
        makeWorkflow({
          definition: {
            triggers: [
              {
                type: 'scheduled',
                with: {
                  rrule: { freq: 'DAILY', interval: 1, tzid: 'UTC', byhour: [9], byminute: [0] },
                },
              },
            ],
            steps: [],
            name: 'RRule',
            enabled: false,
            version: '1',
          },
        }),
        'default',
        mockRequest
      );

      expect(mockLogger.debug).toHaveBeenCalledWith(
        expect.stringContaining('RRule schedule created')
      );
    });
  });
});

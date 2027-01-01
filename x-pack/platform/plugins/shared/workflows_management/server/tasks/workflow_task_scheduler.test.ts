/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { SavedObjectError } from '@kbn/core-saved-objects-common';
import type {
  ConcreteTaskInstance,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import { TaskStatus } from '@kbn/task-manager-plugin/server';
import type { EsWorkflow } from '@kbn/workflows';
import { computeDefinitionBinding } from '@kbn/workflows/server';
import { ConcurrentScheduleUpdateError } from './concurrent_schedule_update_error';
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
    bulkRemove: jest.fn().mockResolvedValue({ statuses: [] }),
    removeIfExists: jest.fn().mockResolvedValue(undefined),
    bulkUpdateSchedules: jest.fn().mockResolvedValue({ tasks: [], errors: [] }),
    ...overrides,
  }) as any;

const makeScheduler = (tm: TaskManagerStartContract, workflow = makeWorkflow()) =>
  new WorkflowTaskScheduler(mockLogger, tm, async () => workflow);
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
  yaml: 'name: Test Workflow',
  createdBy: 'test-user',
  lastUpdatedBy: 'test-user',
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
    it('never installs a directly stored Initiator schedule with the editor credential', async () => {
      const mockTm = makeMockTaskManager();
      const scheduler = makeScheduler(mockTm);
      const workflow = makeWorkflow();
      if (!workflow.definition) throw new Error('Missing definition');
      workflow.definition.settings = { run_as: ' INITIATOR ' };
      await expect(
        scheduler.scheduleWorkflowTasks(workflow, 'default', mockRequest)
      ).rejects.toThrow('Choose Owner or a service account');
      expect(mockTm.schedule).not.toHaveBeenCalled();
      expect(mockTm.removeIfExists).not.toHaveBeenCalled();
    });

    it('schedules a task for each scheduled trigger and returns task IDs', async () => {
      const mockTm = makeMockTaskManager();
      const scheduler = makeScheduler(mockTm);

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
            definitionHash: computeDefinitionBinding({ yaml: 'name: Test Workflow' }),
          },
        }),
        { request: mockRequest }
      );
    });

    it('returns empty array when workflow has no scheduled triggers', async () => {
      const mockTm = makeMockTaskManager();
      const scheduler = makeScheduler(mockTm);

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
      const scheduler = makeScheduler(mockTm);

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
      const scheduler = makeScheduler(mockTm);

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
      const scheduler = makeScheduler(mockTm);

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

  describe('scheduleWorkflowTask — tied to the saved yaml', () => {
    const taskId = 'workflow:test-workflow:scheduled';
    const withStatus = (message: string, statusCode: number) =>
      Object.assign(new Error(message), { statusCode });

    const scheduledWorkflow = (runAs: string, activationId?: string) =>
      makeWorkflow({
        workflowUid: 'uid',
        run_as_activation_id: activationId,
        yaml: `settings:\n  run_as: ${runAs}`,
        definition: {
          name: 'Scheduled',
          version: '1',
          enabled: true,
          triggers: [{ type: 'scheduled', with: { every: '30s' } }],
          steps: [],
          settings: { run_as: runAs },
        },
      });

    it('reconciles an older successful replacement against a newer activation with identical YAML', async () => {
      const tm = makeMockTaskManager();
      const latest = scheduledWorkflow('owner', 'B');
      const read = jest
        .fn()
        .mockResolvedValueOnce(scheduledWorkflow('owner', 'A'))
        .mockResolvedValue(latest);
      const scheduler = new WorkflowTaskScheduler(mockLogger, tm, read);
      await scheduler.updateWorkflowTasks(scheduledWorkflow('owner', 'A'), 'default', mockRequest);
      expect(
        tm.schedule.mock.calls.map(([task, options]) => [task.params.activationId, options])
      ).toEqual([
        ['A', undefined],
        ['B', undefined],
      ]);
      expect(read).toHaveBeenCalledTimes(4);
      expect(read).toHaveBeenCalledWith(latest.id, 'default');
    });

    it.each(['disabled', 'unscheduled', 'new key', 'deleted'])(
      'leaves a newer save alone before removal (%s)',
      async (change) => {
        const tm = makeMockTaskManager();
        const owner = scheduledWorkflow('owner', 'A');
        const latest =
          change === 'deleted'
            ? null
            : change === 'disabled'
              ? { ...owner, enabled: false }
              : change === 'unscheduled'
                ? { ...owner, definition: undefined }
                : scheduledWorkflow('kibana/runner');
        const scheduler = new WorkflowTaskScheduler(mockLogger, tm, async () => latest);
        await expect(
          scheduler.updateWorkflowTasks(owner, 'default', mockRequest)
        ).rejects.toBeInstanceOf(ConcurrentScheduleUpdateError);
        expect(tm.removeIfExists).not.toHaveBeenCalled();
        expect(tm.schedule).not.toHaveBeenCalled();
      }
    );

    it.each(['disabled', 'unscheduled'])(
      'avoids an unversioned delete if the workflow became %s during replacement',
      async (change) => {
        const tm = makeMockTaskManager();
        const owner = scheduledWorkflow('owner', 'A');
        const latest =
          change === 'disabled'
            ? { ...owner, enabled: false }
            : { ...owner, definition: undefined };
        const task = makeTaskInstance(taskId, { version: 'v1' });
        tm.schedule.mockResolvedValue(task);
        tm.get.mockResolvedValue(task);
        const scheduler = new WorkflowTaskScheduler(
          mockLogger,
          tm,
          jest.fn().mockResolvedValueOnce(owner).mockResolvedValue(latest)
        );
        await scheduler.updateWorkflowTasks(owner, 'default', mockRequest);
        expect(tm.removeIfExists).toHaveBeenCalledTimes(1);
        expect(tm.get).toHaveBeenCalledTimes(1);
        expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('unscheduled'));
      }
    );

    it('does not delete the task a concurrent re-enable schedules under the same ID', async () => {
      const tm = makeMockTaskManager();
      const owner = scheduledWorkflow('owner', 'A');
      const read = jest
        .fn()
        .mockResolvedValueOnce(owner)
        .mockImplementationOnce(async () => {
          // A re-enable wins just after the read of the disabled workflow.
          tm.get.mockResolvedValue(makeTaskInstance(taskId, { version: 'v2' }));
          return { ...owner, enabled: false };
        });
      const scheduler = new WorkflowTaskScheduler(mockLogger, tm, read);
      await scheduler.updateWorkflowTasks(owner, 'default', mockRequest);
      expect(tm.removeIfExists).toHaveBeenCalledTimes(1);
      expect(tm.removeIfExists.mock.invocationCallOrder[0]).toBeLessThan(
        tm.schedule.mock.invocationCallOrder[0]
      );
    });

    it('warns and reports a conflict rather than using the stale request to rebuild a keyed schedule', async () => {
      const tm = makeMockTaskManager();
      const owner = scheduledWorkflow('owner', 'A');
      const scheduler = new WorkflowTaskScheduler(
        mockLogger,
        tm,
        jest.fn().mockResolvedValueOnce(owner).mockResolvedValue(scheduledWorkflow('kibana/runner'))
      );
      await expect(
        scheduler.updateWorkflowTasks(owner, 'default', mockRequest)
      ).rejects.toBeInstanceOf(ConcurrentScheduleUpdateError);
      expect(tm.schedule).toHaveBeenCalledTimes(1);
      expect(tm.schedule.mock.calls[0][1]).toBeUndefined();
      expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('no longer matches'));
    });

    it('reports a conflict instead of retrying indefinitely when the activation keeps changing', async () => {
      const tm = makeMockTaskManager();
      let reads = 0;
      const scheduler = new WorkflowTaskScheduler(mockLogger, tm, async () =>
        scheduledWorkflow('owner', String(Math.floor(++reads / 2)))
      );
      await expect(
        scheduler.updateWorkflowTasks(scheduledWorkflow('owner', '0'), 'default', mockRequest)
      ).rejects.toBeInstanceOf(ConcurrentScheduleUpdateError);
      expect(tm.schedule).toHaveBeenCalledTimes(3);
    });

    it('replaces the writer key on entry, keeps editor saves keyless and restores keyed scheduling on exit', async () => {
      const tm = makeMockTaskManager();
      const read = jest.fn();
      const scheduler = new WorkflowTaskScheduler(mockLogger, tm, read);
      const editor = { spaceId: 'default' } as KibanaRequest;
      const owner = scheduledWorkflow('owner', 'activation');
      const keyed = scheduledWorkflow('kibana/runner');

      read.mockResolvedValue(keyed);
      await scheduler.updateWorkflowTasks(keyed, 'default', mockRequest);
      read.mockResolvedValue(owner);
      await scheduler.updateWorkflowTasks(owner, 'default', mockRequest);
      await scheduler.updateWorkflowTasks(owner, 'default', editor);
      read.mockResolvedValue(keyed);
      await scheduler.updateWorkflowTasks(keyed, 'default', editor);

      expect(tm.removeIfExists).toHaveBeenCalledTimes(4);
      expect(tm.schedule.mock.calls.map(([, options]) => options)).toEqual([
        { request: mockRequest },
        undefined,
        undefined,
        { request: editor },
      ]);
      expect(tm.schedule.mock.calls[2][0].params).toEqual({
        workflowId: owner.id,
        spaceId: 'default',
        triggerType: 'scheduled',
        workflowUid: 'uid',
        activationId: 'activation',
        definitionHash: computeDefinitionBinding(owner),
      });
      expect(tm.schedule.mock.calls[3][0].params).not.toHaveProperty('activationId');
    });

    it('never falls back to the writer when the owner activation is missing', async () => {
      const tm = makeMockTaskManager();
      await expect(
        makeScheduler(tm).updateWorkflowTasks(scheduledWorkflow('owner'), 'default', mockRequest)
      ).rejects.toThrow('owner activation');
      expect(tm.schedule).not.toHaveBeenCalled();
    });

    it('creates the task with the hash of the saved yaml, from the request', async () => {
      const mockTm = makeMockTaskManager();
      const saved = makeWorkflow({ yaml: 'name: Saved' });
      const scheduler = makeScheduler(mockTm, saved);

      await scheduler.scheduleWorkflowTasks(saved, 'default', mockRequest);

      expect(mockTm.schedule).toHaveBeenCalledWith(
        expect.objectContaining({
          params: expect.objectContaining({
            definitionHash: computeDefinitionBinding({ yaml: 'name: Saved' }),
          }),
        }),
        { request: mockRequest }
      );
    });

    describe('for a managed workflow', () => {
      const managed = {
        managed: true,
        originManagedWorkflowId: 'origin',
        managedTemplateValues: { recipient: 'World' },
      };
      const scheduleWith = async (overrides: Partial<EsWorkflow>) => {
        const mockTm = makeMockTaskManager();
        await makeScheduler(mockTm, makeWorkflow(overrides)).scheduleWorkflowTasks(
          makeWorkflow(overrides),
          'default',
          mockRequest
        );
        return mockTm.schedule.mock.calls[0][0].params?.definitionHash;
      };

      it('binds the task to the template values, not to the yaml', async () => {
        expect(await scheduleWith({ ...managed, yaml: 'name: v1' })).toBe(
          computeDefinitionBinding({ ...managed, yaml: 'name: v1' })
        );
        expect(await scheduleWith({ ...managed, yaml: 'name: v1' })).toBe(
          await scheduleWith({ ...managed, yaml: 'name: v2, upgraded by registered code' })
        );
      });

      it('binds a different task when the template values differ', async () => {
        expect(await scheduleWith({ ...managed, yaml: 'name: v1' })).not.toBe(
          await scheduleWith({
            ...managed,
            managedTemplateValues: { recipient: 'Someone else' },
            yaml: 'name: v1',
          })
        );
      });
    });

    it('recreates an existing task instead of updating it in place, keeping its cadence', async () => {
      const scheduledAt = new Date('2030-01-01T00:00:00.000Z');
      const mockTm = makeMockTaskManager();
      mockTm.get.mockResolvedValueOnce(makeTaskInstance(taskId, { scheduledAt }));
      mockTm.schedule.mockResolvedValueOnce(makeTaskInstance(taskId));
      const scheduler = makeScheduler(mockTm);

      const result = await scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest);

      expect(result).toEqual([taskId]);
      expect(mockTm.removeIfExists).toHaveBeenCalledWith(taskId);
      expect(mockTm.removeIfExists.mock.invocationCallOrder[0]).toBeLessThan(
        mockTm.schedule.mock.invocationCallOrder[0]
      );
      expect(mockTm.schedule).toHaveBeenCalledWith(
        expect.objectContaining({
          id: taskId,
          schedule: expect.objectContaining({ interval: '30s' }),
          scheduledAt,
          runAt: new Date('2030-01-01T00:00:30.000Z'),
        }),
        { request: mockRequest }
      );
      expect(mockTm.bulkUpdateSchedules).not.toHaveBeenCalled();
    });

    it('creates the task from scratch when none exists', async () => {
      const mockTm = makeMockTaskManager();
      mockTm.get.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError('task', taskId)
      );
      const scheduler = makeScheduler(mockTm);

      await scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest);

      expect(mockTm.schedule).toHaveBeenCalledWith(
        expect.not.objectContaining({ scheduledAt: expect.anything() }),
        { request: mockRequest }
      );
    });

    it('leaves the task alone when reading the existing one fails', async () => {
      const mockTm = makeMockTaskManager();
      mockTm.get.mockRejectedValueOnce(withStatus('Server error', 500));
      const scheduler = makeScheduler(mockTm);

      await expect(
        scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest)
      ).rejects.toThrow('Server error');
      expect(mockTm.removeIfExists).not.toHaveBeenCalled();
      expect(mockTm.schedule).not.toHaveBeenCalled();
    });

    describe('a conflict on create', () => {
      const notFound = () => SavedObjectsErrorHelpers.createGenericNotFoundError('task', taskId);
      const conflict = () => SavedObjectsErrorHelpers.createConflictError('task', taskId);

      it('rejects a conflicting task for identical YAML under another activation', async () => {
        const tm = makeMockTaskManager();
        const workflow = scheduledWorkflow('owner', 'new');
        tm.get.mockRejectedValueOnce(notFound()).mockResolvedValueOnce(
          makeTaskInstance(taskId, {
            params: {
              definitionHash: computeDefinitionBinding(workflow),
              workflowUid: 'uid',
              activationId: 'old',
            },
          })
        );
        tm.schedule.mockRejectedValueOnce(conflict());
        await expect(
          makeScheduler(tm, workflow).updateWorkflowTasks(workflow, 'default', mockRequest)
        ).rejects.toBeInstanceOf(ConcurrentScheduleUpdateError);
      });

      it('keeps the task another save created for the same yaml', async () => {
        const mockTm = makeMockTaskManager();
        mockTm.get.mockRejectedValueOnce(notFound()).mockResolvedValueOnce(
          makeTaskInstance(taskId, {
            params: { definitionHash: computeDefinitionBinding({ yaml: 'name: Test Workflow' }) },
          })
        );
        mockTm.schedule.mockRejectedValueOnce(conflict());
        const scheduler = makeScheduler(mockTm);

        const result = await scheduler.scheduleWorkflowTasks(
          makeWorkflow(),
          'default',
          mockRequest
        );

        expect(result).toEqual([taskId]);
        expect(mockLogger.debug).toHaveBeenCalledWith(
          expect.stringContaining('created by a concurrent save')
        );
      });

      it('reports a task another save created for a different yaml, without logging an error', async () => {
        const mockTm = makeMockTaskManager();
        mockTm.get
          .mockRejectedValueOnce(notFound())
          .mockResolvedValueOnce(
            makeTaskInstance(taskId, { params: { definitionHash: 'hash-of-another-yaml' } })
          );
        mockTm.schedule.mockRejectedValueOnce(conflict());
        const scheduler = makeScheduler(mockTm);

        await expect(
          scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest)
        ).rejects.toBeInstanceOf(ConcurrentScheduleUpdateError);
        expect(mockLogger.error).not.toHaveBeenCalled();
      });

      it('reports it when the task is gone again by the time it is read', async () => {
        const mockTm = makeMockTaskManager();
        mockTm.get.mockRejectedValue(notFound());
        mockTm.schedule.mockRejectedValueOnce(conflict());
        const scheduler = makeScheduler(mockTm);

        await expect(
          scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest)
        ).rejects.toBeInstanceOf(ConcurrentScheduleUpdateError);
      });
    });

    describe('the next run of a replaced task', () => {
      const scheduledAt = new Date('2030-01-01T00:00:00.000Z');
      const runAt = new Date('2030-01-01T00:20:00.000Z');

      it('is kept for an idle task when the schedule did not change, as for a save that only edits metadata', async () => {
        const mockTm = makeMockTaskManager();
        mockTm.get.mockResolvedValueOnce(
          makeTaskInstance(taskId, {
            scheduledAt,
            runAt,
            schedule: { interval: '30s' },
            status: TaskStatus.Idle,
          })
        );
        const scheduler = makeScheduler(mockTm);

        await scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest);

        expect(mockTm.schedule).toHaveBeenCalledWith(
          expect.objectContaining({ scheduledAt, runAt }),
          { request: mockRequest }
        );
      });

      it.each([TaskStatus.Running, TaskStatus.Claiming])(
        'is the next occurrence, not the one being run, for a %s task with an unchanged schedule',
        async (status) => {
          const mockTm = makeMockTaskManager();
          mockTm.get.mockResolvedValueOnce(
            makeTaskInstance(taskId, {
              scheduledAt,
              // The occurrence being run: already past, so keeping it would make the task due at once.
              runAt: scheduledAt,
              schedule: { interval: '30s' },
              status,
            })
          );
          const scheduler = makeScheduler(mockTm);

          await scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest);

          expect(mockTm.schedule).toHaveBeenCalledWith(
            expect.objectContaining({ scheduledAt, runAt: new Date('2030-01-01T00:00:30.000Z') }),
            { request: mockRequest }
          );
        }
      );

      it('counts from when the task was last due when the schedule changed', async () => {
        const mockTm = makeMockTaskManager();
        mockTm.get.mockResolvedValueOnce(
          makeTaskInstance(taskId, { scheduledAt, runAt, schedule: { interval: '10m' } })
        );
        const scheduler = makeScheduler(mockTm);

        await scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest);

        expect(mockTm.schedule).toHaveBeenCalledWith(
          expect.objectContaining({ scheduledAt, runAt: new Date('2030-01-01T00:00:30.000Z') }),
          { request: mockRequest }
        );
      });
    });

    describe('a schedule that cannot be converted', () => {
      const withInvalidSchedule = () =>
        makeWorkflow({
          definition: {
            triggers: [
              // A weekly recurrence needs `byweekday`, which the yaml schema does not enforce.
              { type: 'scheduled', with: { rrule: { freq: 'WEEKLY', interval: 1, tzid: 'UTC' } } },
            ],
            steps: [],
            name: 'Invalid schedule',
            enabled: true,
            version: '1',
          },
        });

      it('removes the task of an earlier save and reports the error', async () => {
        const mockTm = makeMockTaskManager();
        const scheduler = makeScheduler(mockTm);

        await expect(
          scheduler.scheduleWorkflowTasks(withInvalidSchedule(), 'default', mockRequest)
        ).rejects.toThrow('byweekday');

        expect(mockTm.removeIfExists).toHaveBeenCalledWith(taskId);
        expect(mockTm.schedule).not.toHaveBeenCalled();
      });
    });

    describe('a schedule whose next run cannot be calculated', () => {
      // The yaml schema accepts it and it converts, but no occurrence can be found for it.
      const withEndlessInterval = () =>
        makeWorkflow({
          definition: {
            triggers: [
              {
                type: 'scheduled',
                with: { rrule: { freq: 'DAILY', interval: 200000000, tzid: 'UTC' } },
              },
            ],
            steps: [],
            name: 'Endless interval',
            enabled: true,
            version: '1',
          },
        });

      it('removes the task of an earlier save and reports the error', async () => {
        const mockTm = makeMockTaskManager();
        mockTm.get.mockResolvedValueOnce(
          makeTaskInstance(taskId, {
            status: TaskStatus.Idle,
            schedule: { interval: '30s' },
            // An established task: the recurrence starts in the past and has no occurrence after now.
            scheduledAt: new Date('2020-01-01T00:00:00.000Z'),
          })
        );
        const scheduler = makeScheduler(mockTm);

        await expect(
          scheduler.scheduleWorkflowTasks(withEndlessInterval(), 'default', mockRequest)
        ).rejects.toThrow('iteration limit');

        expect(mockTm.removeIfExists).toHaveBeenCalledWith(taskId);
        expect(mockTm.schedule).not.toHaveBeenCalled();
      });
    });

    it('propagates non-409 errors from schedule', async () => {
      const mockTm = makeMockTaskManager();
      mockTm.schedule.mockRejectedValueOnce(withStatus('Server error', 500));
      const scheduler = makeScheduler(mockTm);

      await expect(
        scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest)
      ).rejects.toThrow('Server error');
    });
  });

  describe('unscheduleWorkflowTasks', () => {
    it('removes scheduled task by id', async () => {
      const mockTm = makeMockTaskManager();
      const scheduler = makeScheduler(mockTm);

      await scheduler.unscheduleWorkflowTasks('wf-1');

      expect(mockTm.fetch).not.toHaveBeenCalled();
      expect(mockTm.bulkRemove).not.toHaveBeenCalled();
      expect(mockTm.removeIfExists).toHaveBeenCalledWith('workflow:wf-1:scheduled');
    });

    it('logs error and re-throws when removeIfExists fails', async () => {
      const mockTm = makeMockTaskManager();
      mockTm.removeIfExists.mockRejectedValueOnce(new Error('remove failed'));
      const scheduler = makeScheduler(mockTm);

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
      const scheduler = makeScheduler(mockTm);

      await scheduler.bulkUnscheduleWorkflowTasks(['wf-1', 'wf-2']);

      expect(mockTm.fetch).not.toHaveBeenCalled();
      expect(mockTm.bulkRemove).toHaveBeenCalledWith([
        'workflow:wf-1:scheduled',
        'workflow:wf-2:scheduled',
      ]);
    });

    it('does nothing when workflowIds is empty', async () => {
      const mockTm = makeMockTaskManager();
      const scheduler = makeScheduler(mockTm);

      await scheduler.bulkUnscheduleWorkflowTasks([]);

      expect(mockTm.bulkRemove).not.toHaveBeenCalled();
    });

    it('ignores 404 from bulkRemove', async () => {
      const mockTm = makeMockTaskManager();
      mockTm.bulkRemove.mockResolvedValueOnce({
        statuses: [makeBulkRemoveStatus('wf-1', true), makeBulkRemoveStatus('wf-2', false, 404)],
      });
      const scheduler = makeScheduler(mockTm);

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
      const scheduler = makeScheduler(mockTm);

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
      const scheduler = makeScheduler(mockTm);

      await expect(scheduler.bulkUnscheduleWorkflowTasks(['wf-1'])).resolves.toBeUndefined();
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to bulk unschedule workflow tasks')
      );
    });
  });

  describe('updateWorkflowTasks', () => {
    it('replaces the scheduled tasks of the workflow', async () => {
      const mockTm = makeMockTaskManager();
      const scheduler = makeScheduler(mockTm);

      await scheduler.updateWorkflowTasks(makeWorkflow(), 'default', mockRequest);

      expect(mockTm.removeIfExists).toHaveBeenCalledTimes(1);
      expect(mockTm.schedule).toHaveBeenCalledTimes(1);
    });
  });

  describe('logging', () => {
    it('logs RRule scheduling details with readable format', async () => {
      const mockTm = makeMockTaskManager();
      const scheduler = makeScheduler(mockTm);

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

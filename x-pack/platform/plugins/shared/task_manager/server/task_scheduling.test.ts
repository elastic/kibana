/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import sinon from 'sinon';
import moment from 'moment';

import { TaskScheduling } from './task_scheduling';
import { asErr, asOk } from './lib/result_type';
import { asSpaceId } from '@kbn/core-spaces-common';
import type { ConcreteTaskInstance, TaskInstance, TaskRunAs } from './task';
import { TaskPriority, TaskStatus } from './task';
import { createInitialMiddleware } from './lib/middleware';
import { taskStoreMock } from './task_store.mock';
import { mockLogger } from './test_utils';
import { TaskTypeDictionary } from './task_type_dictionary';
import { taskManagerMock } from './mocks';
import { omit } from 'lodash';
import { httpServerMock } from '@kbn/core/server/mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { TaskAlreadyRunningError } from './lib/errors';
import { taskPollingLifecycleMock } from './polling_lifecycle.mock';
import type { TaskManagerClaimNudgeService } from './claim_nudge/claim_nudge_service';
import { taskManagerClaimNudgeTelemetry } from './otel/claim_nudge_telemetry';
import {
  EnsureScheduledOffsetMs,
  EnsureScheduledResetThresholdSecs,
  MaxEnsureScheduledOffsetSecs,
} from './constants';

let fakeTimer: sinon.SinonFakeTimers;
jest.mock('uuid', () => ({
  v4: () => 'v4uuid',
}));

jest.mock('./constants', () => ({
  ...jest.requireActual('./constants'),
  CONCURRENCY_ALLOW_LIST_BY_TASK_TYPE: ['foo'],
}));

jest.mock('elastic-apm-node', () => ({
  currentTraceparent: 'parent',
  currentTransaction: {
    type: 'taskManager run',
  },
}));

const getTask = (overrides = {}): ConcreteTaskInstance => ({
  id: 'my-foo-id',
  taskType: 'foo',
  params: {},
  state: {},
  schedule: { interval: '1m' },
  scheduledAt: new Date(),
  attempts: 0,
  startedAt: new Date(),
  retryAt: new Date(Date.now() + 5 * 60 * 1000),
  ownerId: '123',
  status: TaskStatus.Idle,
  runAt: new Date(),
  ...overrides,
});

describe('TaskScheduling', () => {
  beforeAll(() => {
    fakeTimer = sinon.useFakeTimers();
  });
  afterAll(() => fakeTimer.restore());

  const mockTaskStore = taskStoreMock.create({});
  const definitions = new TaskTypeDictionary(mockLogger());
  const taskPollingLifecycle = taskPollingLifecycleMock.create({});
  const claimNudgeService = {
    notify: jest.fn(),
  } as unknown as jest.Mocked<TaskManagerClaimNudgeService>;
  const taskSchedulingOpts = {
    taskStore: mockTaskStore,
    logger: mockLogger(),
    middleware: createInitialMiddleware(),
    definitions,
    taskManagerId: '123',
    taskPollingLifecycle,
    claimNudgeService,
  };

  definitions.registerTaskDefinitions({
    foo: {
      title: 'foo',
      maxConcurrency: 2,
      createTaskRunner: jest.fn(),
    },
    priorityOverride: {
      title: 'priority override',
      allowPriorityOverride: true,
      createTaskRunner: jest.fn(),
    },
  });

  let recordClaimNudgeSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.resetAllMocks();
    recordClaimNudgeSpy = jest
      .spyOn(taskManagerClaimNudgeTelemetry, 'recordClaimNudge')
      .mockImplementation(() => {});
    // resetAllMocks wipes the factory default; restore the security-enabled behavior.
    mockTaskStore.willGrantApiKeys.mockImplementation((options) => Boolean(options?.request));
  });

  test('allows scheduling tasks', async () => {
    const taskScheduling = new TaskScheduling(taskSchedulingOpts);
    const task = {
      taskType: 'foo',
      params: {},
      state: {},
    };
    await taskScheduling.schedule(task);
    expect(mockTaskStore.schedule).toHaveBeenCalled();
    expect(mockTaskStore.schedule).toHaveBeenCalledWith(
      {
        ...task,
        id: undefined,
        schedule: undefined,
        traceparent: 'parent',
        enabled: true,
      },
      undefined
    );
  });

  test('should call task store with request if provided', async () => {
    const taskScheduling = new TaskScheduling(taskSchedulingOpts);
    const task = {
      taskType: 'foo',
      params: {},
      state: {},
    };

    const mockRequest = httpServerMock.createKibanaRequest();

    await taskScheduling.schedule(task, { request: mockRequest });

    expect(mockTaskStore.schedule).toHaveBeenCalled();
    expect(mockTaskStore.schedule).toHaveBeenCalledWith(
      {
        ...task,
        id: undefined,
        schedule: undefined,
        traceparent: 'parent',
        enabled: true,
      },
      {
        request: mockRequest,
      }
    );
  });

  test('should pass refreshApiKey false to the task store', async () => {
    const taskScheduling = new TaskScheduling(taskSchedulingOpts);
    const task = {
      taskType: 'foo',
      params: {},
      state: {},
    };

    const mockRequest = httpServerMock.createKibanaRequest();

    await taskScheduling.schedule(task, { request: mockRequest, refreshApiKey: false });

    expect(mockTaskStore.schedule).toHaveBeenCalledWith(expect.anything(), {
      request: mockRequest,
      refreshApiKey: false,
    });
  });

  test('does not notify the claim nudge', async () => {
    const taskScheduling = new TaskScheduling(taskSchedulingOpts);
    const task = {
      taskType: 'foo',
      params: {},
      state: {},
    };
    mockTaskStore.schedule.mockResolvedValueOnce(taskManagerMock.createTask({ id: 'my-foo-id' }));

    await taskScheduling.schedule(task);

    expect(claimNudgeService.notify).not.toHaveBeenCalled();
  });

  describe('requestImmediateClaim', () => {
    test('nudges and refreshes the create for an enabled ad-hoc task', async () => {
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      const task = {
        taskType: 'foo',
        params: {},
        state: {},
      };
      const mockRequest = httpServerMock.createKibanaRequest();
      mockTaskStore.schedule.mockResolvedValueOnce(taskManagerMock.createTask({ id: 'my-foo-id' }));

      const result = await taskScheduling.schedule(task, {
        request: mockRequest,
        requestImmediateClaim: true,
      });

      expect(mockTaskStore.schedule).toHaveBeenCalledWith(expect.anything(), {
        request: mockRequest,
        refresh: true,
      });
      expect(result.id).toEqual('my-foo-id');
      expect(claimNudgeService.notify).toHaveBeenCalledTimes(1);
      expect(recordClaimNudgeSpy).toHaveBeenCalledWith('schedule');
    });

    test('ignores requestImmediateClaim when the task is disabled', async () => {
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      const task = {
        taskType: 'foo',
        params: {},
        state: {},
        enabled: false,
      };
      mockTaskStore.schedule.mockResolvedValueOnce(taskManagerMock.createTask({ id: 'my-foo-id' }));

      await taskScheduling.schedule(task, { requestImmediateClaim: true });

      expect(mockTaskStore.schedule).toHaveBeenCalledWith(expect.anything(), undefined);
      expect(claimNudgeService.notify).not.toHaveBeenCalled();
    });

    test('does not attempt to notify or force a refresh when no claim nudge service is configured', async () => {
      const taskScheduling = new TaskScheduling(omit(taskSchedulingOpts, 'claimNudgeService'));
      const task = {
        taskType: 'foo',
        params: {},
        state: {},
      };
      mockTaskStore.schedule.mockResolvedValueOnce(taskManagerMock.createTask({ id: 'my-foo-id' }));

      await taskScheduling.schedule(task, { requestImmediateClaim: true });

      expect(mockTaskStore.schedule).toHaveBeenCalledWith(expect.anything(), undefined);
      expect(claimNudgeService.notify).not.toHaveBeenCalled();
    });

    test('does not fail the request when the claim nudge notification fails', async () => {
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      const task = {
        taskType: 'foo',
        params: {},
        state: {},
      };
      mockTaskStore.schedule.mockResolvedValueOnce(taskManagerMock.createTask({ id: 'my-foo-id' }));
      claimNudgeService.notify.mockRejectedValueOnce(new Error('nudge index unavailable'));

      const result = await taskScheduling.schedule(task, { requestImmediateClaim: true });

      expect(result.id).toEqual('my-foo-id');
      expect(taskSchedulingOpts.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('nudge index unavailable')
      );
    });

    test('ensureScheduled nudges when it creates a new task', async () => {
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      mockTaskStore.schedule.mockResolvedValueOnce(taskManagerMock.createTask({ id: 'my-foo-id' }));

      await taskScheduling.ensureScheduled(
        {
          id: 'my-foo-id',
          taskType: 'foo',
          params: {},
          state: {},
        },
        { requestImmediateClaim: true }
      );

      expect(mockTaskStore.schedule).toHaveBeenCalledWith(expect.anything(), { refresh: true });
      expect(claimNudgeService.notify).toHaveBeenCalledTimes(1);
    });
  });

  test('allows scheduling tasks that are disabled', async () => {
    const taskScheduling = new TaskScheduling(taskSchedulingOpts);
    const task = {
      taskType: 'foo',
      enabled: false,
      params: {},
      state: {},
    };
    await taskScheduling.schedule(task);
    expect(mockTaskStore.schedule).toHaveBeenCalled();
    expect(mockTaskStore.schedule).toHaveBeenCalledWith(
      {
        ...task,
        id: undefined,
        schedule: undefined,
        traceparent: 'parent',
        enabled: false,
      },
      undefined
    );
  });

  test('allows scheduling existing tasks that may have already been scheduled', async () => {
    const taskScheduling = new TaskScheduling(taskSchedulingOpts);
    mockTaskStore.schedule.mockRejectedValueOnce({
      statusCode: 409,
    });

    const result = await taskScheduling.ensureScheduled({
      id: 'my-foo-id',
      taskType: 'foo',
      params: {},
      state: {},
    });

    expect(result.id).toEqual('my-foo-id');
  });

  test('does not notify the claim nudge when ensureScheduled finds the task already scheduled', async () => {
    const taskScheduling = new TaskScheduling(taskSchedulingOpts);
    mockTaskStore.schedule.mockRejectedValueOnce({
      statusCode: 409,
    });

    // Nothing became claimable: the existing task keeps its own runAt.
    await taskScheduling.ensureScheduled(
      {
        id: 'my-foo-id',
        taskType: 'foo',
        params: {},
        state: {},
      },
      { requestImmediateClaim: true }
    );

    expect(claimNudgeService.notify).not.toHaveBeenCalled();
  });

  test('does not notify the claim nudge when a 409 reschedules an existing recurring task', async () => {
    const taskScheduling = new TaskScheduling(taskSchedulingOpts);
    jest
      .spyOn(taskScheduling, 'bulkUpdateSchedules')
      .mockResolvedValue({ tasks: [getTask()], errors: [] });
    mockTaskStore.schedule.mockRejectedValueOnce({
      statusCode: 409,
    });

    // The 409 path moves `runAt` here, but the task already existed, so there is nothing to nudge.
    await taskScheduling.ensureScheduled(
      {
        id: 'my-foo-id',
        taskType: 'foo',
        params: {},
        state: {},
        schedule: { interval: '1m' },
      },
      { requestImmediateClaim: true }
    );

    expect(claimNudgeService.notify).not.toHaveBeenCalled();
  });

  test('tries to updates schedule for tasks that have already been scheduled', async () => {
    const task = getTask();
    const taskScheduling = new TaskScheduling(taskSchedulingOpts);
    const bulkUpdateScheduleSpy = jest
      .spyOn(taskScheduling, 'bulkUpdateSchedules')
      .mockResolvedValue({ tasks: [task], errors: [] });
    mockTaskStore.schedule.mockRejectedValueOnce({
      statusCode: 409,
    });

    const result = await taskScheduling.ensureScheduled(task);

    expect(bulkUpdateScheduleSpy).toHaveBeenCalledWith(
      ['my-foo-id'],
      { interval: '1m' },
      undefined
    );

    expect(result.id).toEqual('my-foo-id');
  });

  test('forwards options to bulkUpdateSchedules when updating schedule for tasks that have already been scheduled', async () => {
    const task = getTask();
    const taskScheduling = new TaskScheduling(taskSchedulingOpts);
    const bulkUpdateScheduleSpy = jest
      .spyOn(taskScheduling, 'bulkUpdateSchedules')
      .mockResolvedValue({ tasks: [task], errors: [] });
    mockTaskStore.schedule.mockRejectedValueOnce({
      statusCode: 409,
    });

    const mockRequest = httpServerMock.createKibanaRequest();
    const result = await taskScheduling.ensureScheduled(task, { request: mockRequest });

    expect(bulkUpdateScheduleSpy).toHaveBeenCalledWith(
      ['my-foo-id'],
      { interval: '1m' },
      {
        request: mockRequest,
      }
    );

    expect(result.id).toEqual('my-foo-id');
  });

  test('does not schedule a user scoped task that already exists, so no API key is granted', async () => {
    const task = getTask();
    const taskScheduling = new TaskScheduling(taskSchedulingOpts);
    const bulkUpdateScheduleSpy = jest
      .spyOn(taskScheduling, 'bulkUpdateSchedules')
      .mockResolvedValue({ tasks: [task], errors: [] });
    mockTaskStore.taskExists.mockResolvedValue(true);

    const mockRequest = httpServerMock.createKibanaRequest();
    const result = await taskScheduling.ensureScheduled(task, { request: mockRequest });

    expect(mockTaskStore.taskExists).toHaveBeenCalledWith('my-foo-id');
    expect(mockTaskStore.schedule).not.toHaveBeenCalled();
    expect(bulkUpdateScheduleSpy).toHaveBeenCalledWith(
      ['my-foo-id'],
      { interval: '1m' },
      {
        request: mockRequest,
      }
    );
    expect(result.id).toEqual('my-foo-id');
  });

  test('grants an API key only once when ensureScheduled is called repeatedly for the same task', async () => {
    const task = getTask();
    const taskScheduling = new TaskScheduling(taskSchedulingOpts);
    jest
      .spyOn(taskScheduling, 'bulkUpdateSchedules')
      .mockResolvedValue({ tasks: [task], errors: [] });
    mockTaskStore.taskExists.mockResolvedValueOnce(false).mockResolvedValue(true);

    const mockRequest = httpServerMock.createKibanaRequest();
    await taskScheduling.ensureScheduled(task, { request: mockRequest });
    await taskScheduling.ensureScheduled(task, { request: mockRequest });
    await taskScheduling.ensureScheduled(task, { request: mockRequest });

    // Only the first call reaches the store, which is where the API key is granted.
    expect(mockTaskStore.schedule).toHaveBeenCalledTimes(1);
  });

  test('does not look up the task when scheduling without a request', async () => {
    const task = getTask();
    const taskScheduling = new TaskScheduling(taskSchedulingOpts);
    jest
      .spyOn(taskScheduling, 'bulkUpdateSchedules')
      .mockResolvedValue({ tasks: [task], errors: [] });
    mockTaskStore.schedule.mockRejectedValueOnce({ statusCode: 409 });

    await taskScheduling.ensureScheduled(task);

    expect(mockTaskStore.taskExists).not.toHaveBeenCalled();
    expect(mockTaskStore.schedule).toHaveBeenCalled();
  });

  test('does not look up the task when the store will not grant API keys despite a request (e.g. security disabled)', async () => {
    const task = getTask();
    const taskScheduling = new TaskScheduling(taskSchedulingOpts);
    jest
      .spyOn(taskScheduling, 'bulkUpdateSchedules')
      .mockResolvedValue({ tasks: [task], errors: [] });
    mockTaskStore.willGrantApiKeys.mockReturnValue(false);
    mockTaskStore.schedule.mockRejectedValueOnce({ statusCode: 409 });

    const mockRequest = httpServerMock.createKibanaRequest();
    await taskScheduling.ensureScheduled(task, { request: mockRequest });

    // No key would be granted, so there is no leak to guard against and the lookup is skipped.
    expect(mockTaskStore.taskExists).not.toHaveBeenCalled();
    expect(mockTaskStore.schedule).toHaveBeenCalled();
  });

  describe('ensureScheduled runAt offset', () => {
    const thresholdMs = EnsureScheduledResetThresholdSecs * 1000;
    const startupOpts = { ...taskSchedulingOpts, isStartupWindowOpen: () => true };
    function adHocTask(id: string, overrides: Partial<TaskInstance> = {}) {
      return { id, taskType: 'foo', params: {}, state: {}, ...overrides };
    }

    function scheduledRunAts(): Array<Date | undefined> {
      return mockTaskStore.schedule.mock.calls.map(([task]) => task.runAt);
    }

    // Other tests rely on the fake clock staying where it was, so it is put back afterwards.
    let clockBeforeSuite: number;
    beforeAll(() => {
      clockBeforeSuite = Date.now();
    });
    afterAll(() => {
      fakeTimer.setSystemTime(clockBeforeSuite);
    });

    beforeEach(() => {
      // A new instance has no previous call, which is treated as one at time 0.
      fakeTimer.setSystemTime(clockBeforeSuite + thresholdMs);
    });

    test('adds an offset that grows with each call made within the threshold', async () => {
      const taskScheduling = new TaskScheduling(startupOpts);
      const start = Date.now();

      await taskScheduling.ensureScheduled(adHocTask('task-1'));
      await taskScheduling.ensureScheduled(adHocTask('task-2'));
      await taskScheduling.ensureScheduled(adHocTask('task-3'));
      await taskScheduling.ensureScheduled(adHocTask('task-4'));

      expect(scheduledRunAts()).toEqual([
        new Date(start),
        new Date(start + EnsureScheduledOffsetMs),
        new Date(start + 2 * EnsureScheduledOffsetMs),
        new Date(start + 3 * EnsureScheduledOffsetMs),
      ]);
    });

    test('offsets from the time of each call', async () => {
      const taskScheduling = new TaskScheduling(startupOpts);
      const firstCall = Date.now();

      await taskScheduling.ensureScheduled(adHocTask('task-1'));
      fakeTimer.tick(1000);
      await taskScheduling.ensureScheduled(adHocTask('task-2'));
      const secondCall = Date.now();
      fakeTimer.tick(1000);
      await taskScheduling.ensureScheduled(adHocTask('task-3'));
      const thirdCall = Date.now();

      expect(scheduledRunAts()).toEqual([
        new Date(firstCall),
        new Date(secondCall + EnsureScheduledOffsetMs),
        new Date(thirdCall + 2 * EnsureScheduledOffsetMs),
      ]);
    });

    test('keeps growing while each call is within the threshold of the previous one', async () => {
      const taskScheduling = new TaskScheduling(startupOpts);

      await taskScheduling.ensureScheduled(adHocTask('task-1'));
      fakeTimer.tick(thresholdMs - 1);
      await taskScheduling.ensureScheduled(adHocTask('task-2'));
      fakeTimer.tick(thresholdMs - 1);
      await taskScheduling.ensureScheduled(adHocTask('task-3'));
      const thirdCall = Date.now();

      expect(scheduledRunAts()[2]).toEqual(new Date(thirdCall + 2 * EnsureScheduledOffsetMs));
    });

    test('resets the offset once a call is at least the threshold after the previous one', async () => {
      const taskScheduling = new TaskScheduling(startupOpts);
      const firstCall = Date.now();

      await taskScheduling.ensureScheduled(adHocTask('task-1'));
      await taskScheduling.ensureScheduled(adHocTask('task-2'));
      fakeTimer.tick(thresholdMs);
      const afterReset = Date.now();
      await taskScheduling.ensureScheduled(adHocTask('task-3'));
      await taskScheduling.ensureScheduled(adHocTask('task-4'));

      expect(scheduledRunAts()).toEqual([
        new Date(firstCall),
        new Date(firstCall + EnsureScheduledOffsetMs),
        new Date(afterReset),
        new Date(afterReset + EnsureScheduledOffsetMs),
      ]);
    });

    test('does not change an explicit runAt, but still counts the call', async () => {
      const taskScheduling = new TaskScheduling(startupOpts);
      const start = Date.now();
      const explicitRunAt = new Date(start + 60 * 60 * 1000);

      await taskScheduling.ensureScheduled(adHocTask('task-1'));
      await taskScheduling.ensureScheduled(adHocTask('task-2', { runAt: explicitRunAt }));
      await taskScheduling.ensureScheduled(adHocTask('task-3'));

      expect(scheduledRunAts()).toEqual([
        new Date(start),
        explicitRunAt,
        new Date(start + 2 * EnsureScheduledOffsetMs),
      ]);
    });

    test('does not set runAt for an rrule schedule, but still counts the call', async () => {
      const taskScheduling = new TaskScheduling(startupOpts);
      const start = Date.now();
      const rrule = { freq: 3, interval: 1, tzid: 'UTC', byhour: [3], byminute: [0] };

      await taskScheduling.ensureScheduled(adHocTask('task-1'));
      await taskScheduling.ensureScheduled(adHocTask('task-2', { schedule: { rrule } }));
      await taskScheduling.ensureScheduled(adHocTask('task-3'));

      expect(scheduledRunAts()).toEqual([
        new Date(start),
        undefined,
        new Date(start + 2 * EnsureScheduledOffsetMs),
      ]);
    });

    test('counts calls for tasks that already exist', async () => {
      const taskScheduling = new TaskScheduling(startupOpts);
      mockTaskStore.schedule.mockRejectedValueOnce({ statusCode: 409 });

      await taskScheduling.ensureScheduled(adHocTask('existing-task'));
      await taskScheduling.ensureScheduled(adHocTask('task-2'));
      const secondCall = Date.now();

      expect(scheduledRunAts()[1]).toEqual(new Date(secondCall + EnsureScheduledOffsetMs));
    });

    test('resets the offset to 0 once it would exceed the maximum', async () => {
      const taskScheduling = new TaskScheduling(startupOpts);
      const maxSteps = (MaxEnsureScheduledOffsetSecs * 1000) / EnsureScheduledOffsetMs;
      const start = Date.now();

      for (let i = 0; i < maxSteps + 4; i++) {
        await taskScheduling.ensureScheduled(adHocTask(`task-${i}`));
      }

      expect(scheduledRunAts().slice(maxSteps)).toEqual([
        new Date(start + MaxEnsureScheduledOffsetSecs * 1000),
        new Date(start),
        new Date(start + EnsureScheduledOffsetMs),
        new Date(start + 2 * EnsureScheduledOffsetMs),
      ]);
    });

    test('never offsets by more than the maximum while called continuously', async () => {
      const taskScheduling = new TaskScheduling(startupOpts);
      const maxOffsetMs = MaxEnsureScheduledOffsetSecs * 1000;
      const offsets: number[] = [];

      for (let i = 0; i < 300; i++) {
        await taskScheduling.ensureScheduled(adHocTask(`task-${i}`));
        offsets.push(Number(scheduledRunAts()[i]) - Date.now());
        fakeTimer.tick(100);
      }

      expect(Math.max(...offsets)).toBe(maxOffsetMs);
    });

    test('tracks the offset separately for each TaskScheduling instance', async () => {
      const first = new TaskScheduling(startupOpts);
      const second = new TaskScheduling(startupOpts);
      const start = Date.now();

      await first.ensureScheduled(adHocTask('task-1'));
      await second.ensureScheduled(adHocTask('task-2'));

      expect(scheduledRunAts()).toEqual([new Date(start), new Date(start)]);
    });

    test('does not set runAt when no startup window is provided', async () => {
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);

      await taskScheduling.ensureScheduled(adHocTask('task-1'));
      await taskScheduling.ensureScheduled(adHocTask('task-2'));

      expect(scheduledRunAts()).toEqual([undefined, undefined]);
    });

    test('stops setting runAt once the startup window closes', async () => {
      let windowOpen = true;
      const taskScheduling = new TaskScheduling({
        ...taskSchedulingOpts,
        isStartupWindowOpen: () => windowOpen,
      });
      const start = Date.now();

      await taskScheduling.ensureScheduled(adHocTask('task-1'));
      await taskScheduling.ensureScheduled(adHocTask('task-2'));
      windowOpen = false;
      await taskScheduling.ensureScheduled(adHocTask('task-3'));
      await taskScheduling.ensureScheduled(adHocTask('task-4'));

      expect(scheduledRunAts()).toEqual([
        new Date(start),
        new Date(start + EnsureScheduledOffsetMs),
        undefined,
        undefined,
      ]);
    });
  });

  describe('ensureScheduled with regenerateApiKey', () => {
    const oneOffTask = (overrides = {}) =>
      getTask({ id: 'resume-task', schedule: undefined, ...overrides });
    const mockRequest = httpServerMock.createKibanaRequest();
    const options = { request: mockRequest, cloneApiKey: true, regenerateApiKey: true };

    test('replaces the key of an existing one-off task without touching its other attributes', async () => {
      const existing = oneOffTask();
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      mockTaskStore.taskExists.mockResolvedValue(true);
      mockTaskStore.bulkGet.mockResolvedValue([asOk(existing)]);
      mockTaskStore.bulkUpdate.mockResolvedValue([asOk(existing)]);

      const result = await taskScheduling.ensureScheduled(
        { id: existing.id, taskType: 'foo', params: {}, state: {} },
        options
      );

      expect(result.id).toEqual(existing.id);
      expect(mockTaskStore.schedule).not.toHaveBeenCalled();
      expect(mockTaskStore.bulkUpdate).toHaveBeenCalledTimes(1);
      // The task doc is written back as read; only the store's key regeneration changes it.
      expect(mockTaskStore.bulkUpdate).toHaveBeenCalledWith([existing], {
        validate: false,
        mergeAttributes: undefined,
        options: { request: mockRequest, cloneApiKey: true, regenerateApiKey: true },
      });
    });

    test('does not write an existing one-off task when regenerateApiKey is set without a request', async () => {
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      // No request: the existence pre-check is skipped and the task is found through the conflict.
      mockTaskStore.schedule.mockRejectedValueOnce({ statusCode: 409 });

      const result = await taskScheduling.ensureScheduled(
        { id: 'resume-task', taskType: 'foo', params: {}, state: {} },
        { regenerateApiKey: true }
      );

      expect(result.id).toEqual('resume-task');
      expect(mockTaskStore.bulkGet).not.toHaveBeenCalled();
      expect(mockTaskStore.bulkUpdate).not.toHaveBeenCalled();
    });

    test('does not write an existing one-off task when regenerateApiKey is not set', async () => {
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      mockTaskStore.taskExists.mockResolvedValue(true);

      await taskScheduling.ensureScheduled(
        { id: 'resume-task', taskType: 'foo', params: {}, state: {} },
        { request: mockRequest, cloneApiKey: true }
      );

      expect(mockTaskStore.bulkGet).not.toHaveBeenCalled();
      expect(mockTaskStore.bulkUpdate).not.toHaveBeenCalled();
    });

    test.each([TaskStatus.Claiming, TaskStatus.Running, TaskStatus.Failed])(
      'leaves a task in status %s alone',
      async (status) => {
        const existing = oneOffTask({ status });
        const taskScheduling = new TaskScheduling(taskSchedulingOpts);
        mockTaskStore.taskExists.mockResolvedValue(true);
        mockTaskStore.bulkGet.mockResolvedValue([asOk(existing)]);
        mockTaskStore.bulkUpdate.mockResolvedValue([]);

        await taskScheduling.ensureScheduled(
          { id: existing.id, taskType: 'foo', params: {}, state: {} },
          options
        );

        expect(mockTaskStore.bulkUpdate.mock.calls[0][0]).toEqual([]);
      }
    );

    test('also replaces the key when the task is found through the version conflict on schedule', async () => {
      const existing = oneOffTask();
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      // The task is created by another writer between the existence check and the write.
      mockTaskStore.taskExists.mockResolvedValue(false);
      mockTaskStore.schedule.mockRejectedValueOnce({ statusCode: 409 });
      mockTaskStore.bulkGet.mockResolvedValue([asOk(existing)]);
      mockTaskStore.bulkUpdate.mockResolvedValue([asOk(existing)]);

      await taskScheduling.ensureScheduled(
        { id: existing.id, taskType: 'foo', params: {}, state: {} },
        options
      );

      expect(mockTaskStore.bulkUpdate).toHaveBeenCalledWith([existing], {
        validate: false,
        mergeAttributes: undefined,
        options: { request: mockRequest, cloneApiKey: true, regenerateApiKey: true },
      });
    });

    test('retries the key replacement on a version conflict', async () => {
      const existing = oneOffTask();
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      mockTaskStore.taskExists.mockResolvedValue(true);
      mockTaskStore.bulkGet.mockResolvedValue([asOk(existing)]);
      mockTaskStore.bulkUpdate
        .mockResolvedValueOnce([
          {
            tag: 'err',
            error: {
              type: 'task',
              id: existing.id,
              error: { statusCode: 409, error: 'Conflict', message: 'version conflict' },
            },
          },
        ])
        .mockResolvedValueOnce([asOk(existing)]);

      await expect(
        taskScheduling.ensureScheduled(
          { id: existing.id, taskType: 'foo', params: {}, state: {} },
          options
        )
      ).resolves.toEqual(expect.objectContaining({ id: existing.id }));

      expect(mockTaskStore.bulkUpdate).toHaveBeenCalledTimes(2);
    });

    describe('when every attempt to replace the key hits a version conflict', () => {
      const conflict = (id: string) => ({
        tag: 'err' as const,
        error: {
          type: 'task',
          id,
          error: { statusCode: 409, error: 'Conflict', message: 'version conflict' },
        },
      });

      test('rejects with a conflict error so the caller can retry', async () => {
        const existing = oneOffTask();
        const taskScheduling = new TaskScheduling(taskSchedulingOpts);
        mockTaskStore.taskExists.mockResolvedValue(true);
        mockTaskStore.bulkGet.mockResolvedValue([asOk(existing)]);
        mockTaskStore.bulkUpdate.mockResolvedValue([conflict(existing.id)]);

        const error = await taskScheduling
          .ensureScheduled({ id: existing.id, taskType: 'foo', params: {}, state: {} }, options)
          .then(
            () => undefined,
            (err: Error) => err
          );

        expect(error?.message).toBe(
          'The API key of task "resume-task" could not be regenerated because the task was updated concurrently; retry'
        );
        expect(SavedObjectsErrorHelpers.isConflictError(error!)).toBe(true);
        // initial attempt + 2 retries
        expect(mockTaskStore.bulkUpdate).toHaveBeenCalledTimes(3);
      });

      test('rejects with a conflict error for a recurring task too', async () => {
        const existing = getTask();
        const taskScheduling = new TaskScheduling(taskSchedulingOpts);
        mockTaskStore.taskExists.mockResolvedValue(true);
        mockTaskStore.bulkGet.mockResolvedValue([asOk(existing)]);
        mockTaskStore.bulkUpdate.mockResolvedValue([conflict(existing.id)]);

        const error = await taskScheduling.ensureScheduled(existing, options).then(
          () => undefined,
          (err: Error) => err
        );

        expect(SavedObjectsErrorHelpers.isConflictError(error!)).toBe(true);
      });

      test('still tolerates the conflict for a plain schedule update without regenerateApiKey', async () => {
        const existing = getTask();
        const taskScheduling = new TaskScheduling(taskSchedulingOpts);
        mockTaskStore.taskExists.mockResolvedValue(true);
        mockTaskStore.bulkGet.mockResolvedValue([
          asOk({ ...existing, schedule: { interval: '5m' } }),
        ]);
        mockTaskStore.bulkUpdate.mockResolvedValue([conflict(existing.id)]);

        await expect(
          taskScheduling.ensureScheduled(existing, { request: mockRequest })
        ).resolves.toEqual(expect.objectContaining({ id: existing.id }));
      });
    });

    test('tolerates the task being removed before the key replacement', async () => {
      const existing = oneOffTask();
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      mockTaskStore.taskExists.mockResolvedValue(true);
      mockTaskStore.bulkGet.mockResolvedValue([asOk(existing)]);
      mockTaskStore.bulkUpdate.mockResolvedValue([
        {
          tag: 'err',
          error: {
            type: 'task',
            id: existing.id,
            error: { statusCode: 404, error: 'Not Found', message: 'gone' },
          },
        },
      ]);

      await expect(
        taskScheduling.ensureScheduled(
          { id: existing.id, taskType: 'foo', params: {}, state: {} },
          options
        )
      ).resolves.toEqual(expect.objectContaining({ id: existing.id }));
    });

    test('throws when the key replacement fails for another reason', async () => {
      const existing = oneOffTask();
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      mockTaskStore.taskExists.mockResolvedValue(true);
      mockTaskStore.bulkGet.mockResolvedValue([asOk(existing)]);
      mockTaskStore.bulkUpdate.mockResolvedValue([
        {
          tag: 'err',
          error: {
            type: 'task',
            id: existing.id,
            error: { statusCode: 500, error: 'Internal', message: 'key grant failed' },
          },
        },
      ]);

      await expect(
        taskScheduling.ensureScheduled(
          { id: existing.id, taskType: 'foo', params: {}, state: {} },
          options
        )
      ).rejects.toThrow(
        'Tried to regenerate API key of existing task "resume-task" but failed with error: key grant failed'
      );
    });

    test('regenerates the key of an existing recurring task through the schedule update', async () => {
      const existing = getTask();
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      mockTaskStore.taskExists.mockResolvedValue(true);
      mockTaskStore.bulkGet.mockResolvedValue([asOk(existing)]);
      mockTaskStore.bulkUpdate.mockResolvedValue([asOk(existing)]);

      await taskScheduling.ensureScheduled(existing, options);

      // The schedule is unchanged, so only the key changes and the task is written as read.
      expect(mockTaskStore.bulkUpdate).toHaveBeenCalledWith([existing], {
        validate: false,
        mergeAttributes: false,
        options: { request: mockRequest, cloneApiKey: true, regenerateApiKey: true },
      });
    });

    test('does not regenerate the key of a claimed recurring task', async () => {
      const existing = getTask({ status: TaskStatus.Running });
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      mockTaskStore.taskExists.mockResolvedValue(true);
      mockTaskStore.bulkGet.mockResolvedValue([asOk(existing)]);
      mockTaskStore.bulkUpdate.mockResolvedValue([]);

      await taskScheduling.ensureScheduled(existing, options);

      expect(mockTaskStore.bulkUpdate.mock.calls[0][0]).toEqual([]);
    });
  });

  test('does not try to update schedule for tasks that have already been scheduled if no schedule is provided', async () => {
    const taskScheduling = new TaskScheduling(taskSchedulingOpts);
    const bulkUpdateScheduleSpy = jest.spyOn(taskScheduling, 'bulkUpdateSchedules');
    mockTaskStore.schedule.mockRejectedValueOnce({
      statusCode: 409,
    });

    const result = await taskScheduling.ensureScheduled({
      id: 'my-foo-id',
      taskType: 'foo',
      params: {},
      state: {},
    });

    expect(bulkUpdateScheduleSpy).not.toHaveBeenCalled();

    expect(result.id).toEqual('my-foo-id');
  });

  test('propagates error when trying to update schedule for tasks that have already been scheduled', async () => {
    const task = getTask();
    const taskScheduling = new TaskScheduling(taskSchedulingOpts);
    const bulkUpdateScheduleSpy = jest
      .spyOn(taskScheduling, 'bulkUpdateSchedules')
      .mockResolvedValue({
        tasks: [],
        errors: [
          {
            id: 'my-foo-id',
            type: 'task',
            error: {
              error: 'error',
              message: 'Failed to update schedule for reasons',
              statusCode: 500,
            },
          },
        ],
      });
    mockTaskStore.schedule.mockRejectedValueOnce({
      statusCode: 409,
    });

    await expect(taskScheduling.ensureScheduled(task)).rejects.toMatchInlineSnapshot(
      `[Error: Tried to update schedule for existing task "my-foo-id" but failed with error: Failed to update schedule for reasons]`
    );

    expect(bulkUpdateScheduleSpy).toHaveBeenCalledWith(
      ['my-foo-id'],
      { interval: '1m' },
      undefined
    );
  });

  test('handles VERSION_CONFLICT_STATUS errors when trying to update schedule for tasks that have already been scheduled', async () => {
    const task = getTask();
    const taskScheduling = new TaskScheduling(taskSchedulingOpts);
    const bulkUpdateScheduleSpy = jest
      .spyOn(taskScheduling, 'bulkUpdateSchedules')
      .mockResolvedValue({
        tasks: [],
        errors: [
          {
            id: 'my-foo-id',
            type: 'task',
            error: {
              error: 'error',
              message: 'Failed to update schedule due to version conflict',
              statusCode: 409,
            },
          },
        ],
      });
    mockTaskStore.schedule.mockRejectedValueOnce({
      statusCode: 409,
    });

    const result = await taskScheduling.ensureScheduled(task);

    expect(bulkUpdateScheduleSpy).toHaveBeenCalledWith(
      ['my-foo-id'],
      { interval: '1m' },
      undefined
    );
    expect(result.id).toEqual('my-foo-id');
  });

  test('handles NOT_FOUND_STATUS errors when trying to update schedule for tasks that have already been scheduled', async () => {
    const task = getTask();
    const taskScheduling = new TaskScheduling(taskSchedulingOpts);
    const bulkUpdateScheduleSpy = jest
      .spyOn(taskScheduling, 'bulkUpdateSchedules')
      .mockResolvedValue({
        tasks: [],
        errors: [
          {
            id: 'my-foo-id',
            type: 'task',
            error: {
              error: 'Not Found',
              message: 'Saved object [task/my-foo-id] not found',
              statusCode: 404,
            },
          },
        ],
      });
    mockTaskStore.schedule.mockRejectedValueOnce({
      statusCode: 409,
    });

    const result = await taskScheduling.ensureScheduled(task);

    expect(bulkUpdateScheduleSpy).toHaveBeenCalledWith(
      ['my-foo-id'],
      { interval: '1m' },
      undefined
    );
    expect(result.id).toEqual('my-foo-id');
  });

  test('doesnt ignore failure to scheduling existing tasks for reasons other than already being scheduled', async () => {
    const taskScheduling = new TaskScheduling(taskSchedulingOpts);
    mockTaskStore.schedule.mockRejectedValueOnce({
      statusCode: 500,
    });

    return expect(
      taskScheduling.ensureScheduled({
        id: 'my-foo-id',
        taskType: 'foo',
        params: {},
        state: {},
      })
    ).rejects.toMatchObject({
      statusCode: 500,
    });
  });

  test('doesnt allow naively rescheduling existing tasks that have already been scheduled', async () => {
    const taskScheduling = new TaskScheduling(taskSchedulingOpts);
    mockTaskStore.schedule.mockRejectedValueOnce({
      statusCode: 409,
    });

    return expect(
      taskScheduling.schedule({
        id: 'my-foo-id',
        taskType: 'foo',
        params: {},
        state: {},
      })
    ).rejects.toMatchObject({
      statusCode: 409,
    });
  });

  describe('runAs', () => {
    const runAs: TaskRunAs = {
      workloadType: 'workflow',
      workloadId: 'workflow-1',
      spaceId: 'default',
      expectedServiceAccountId: 'service-account-1',
    };
    const serviceAccountCredential = { type: 'service_account', ...runAs };
    const middlewareRunAs: TaskRunAs = { ...runAs, workloadId: 'workflow-2' };

    const createTaskSchedulingWithMiddlewareRunAs = () => {
      const beforeSave = jest.fn(async ({ taskInstance }: { taskInstance: TaskInstance }) => ({
        taskInstance: { ...taskInstance, runAs: middlewareRunAs },
      }));
      const taskScheduling = new TaskScheduling({
        ...taskSchedulingOpts,
        middleware: { ...createInitialMiddleware(), beforeSave },
      });
      return { beforeSave, taskScheduling };
    };

    test('schedule keeps the runAs of the caller and hides it from the middleware', async () => {
      const { beforeSave, taskScheduling } = createTaskSchedulingWithMiddlewareRunAs();

      await taskScheduling.schedule({ taskType: 'foo', params: {}, state: {}, runAs });
      await taskScheduling.schedule({ taskType: 'foo', params: {}, state: {} });

      expect(beforeSave.mock.calls[0][0].taskInstance).not.toHaveProperty('runAs');
      expect(mockTaskStore.schedule.mock.calls[0][0].runAs).toEqual(runAs);
      expect(mockTaskStore.schedule.mock.calls[1][0]).not.toHaveProperty('runAs');
    });

    test('bulkSchedule keeps the runAs of the caller and hides it from the middleware', async () => {
      const { beforeSave, taskScheduling } = createTaskSchedulingWithMiddlewareRunAs();

      await taskScheduling.bulkSchedule([
        { taskType: 'foo', params: {}, state: {}, runAs },
        { taskType: 'foo', params: {}, state: {} },
      ]);

      expect(beforeSave.mock.calls[0][0].taskInstance).not.toHaveProperty('runAs');
      expect(beforeSave.mock.calls[1][0].taskInstance).not.toHaveProperty('runAs');
      const [[serviceAccountTask, apiKeyTask]] = mockTaskStore.bulkSchedule.mock.calls[0];
      expect(serviceAccountTask.runAs).toEqual(runAs);
      expect(apiKeyTask).not.toHaveProperty('runAs');
    });

    test.each([
      { name: 'a different runAs', stored: serviceAccountCredential, requested: middlewareRunAs },
      { name: 'runAs for a task without one', stored: undefined, requested: runAs },
      {
        name: 'no runAs for a task with one',
        stored: serviceAccountCredential,
        requested: undefined,
      },
    ])(
      'ensureScheduled rejects with a conflict when called with $name',
      async ({ stored, requested }) => {
        const taskScheduling = new TaskScheduling(taskSchedulingOpts);
        const bulkUpdateSchedulesSpy = jest.spyOn(taskScheduling, 'bulkUpdateSchedules');
        mockTaskStore.schedule.mockRejectedValueOnce({ statusCode: 409 });
        mockTaskStore.getCredential.mockResolvedValueOnce(stored);

        const error = await taskScheduling
          .ensureScheduled({ ...getTask(), runAs: requested })
          .catch((e) => e);

        expect(SavedObjectsErrorHelpers.isConflictError(error)).toBe(true);
        expect(error.statusCode).toBe(409);
        expect(error.message).toBe(
          'Task "my-foo-id" exists with a different runAs. Remove it and schedule it again.'
        );
        expect(mockTaskStore.getCredential).toHaveBeenCalledWith('my-foo-id');
        expect(bulkUpdateSchedulesSpy).not.toHaveBeenCalled();
      }
    );

    test('ensureScheduled updates the schedule of an existing task that has the same runAs', async () => {
      const task = { ...getTask(), runAs };
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      const bulkUpdateSchedulesSpy = jest
        .spyOn(taskScheduling, 'bulkUpdateSchedules')
        .mockResolvedValue({ tasks: [task], errors: [] });
      mockTaskStore.schedule.mockRejectedValueOnce({ statusCode: 409 });
      mockTaskStore.getCredential.mockResolvedValueOnce(serviceAccountCredential);

      const result = await taskScheduling.ensureScheduled(task);

      expect(bulkUpdateSchedulesSpy).toHaveBeenCalledWith(
        ['my-foo-id'],
        { interval: '1m' },
        undefined
      );
      expect(result.id).toEqual('my-foo-id');
    });

    test('ensureScheduled updates the schedule of an existing task that is removed before its credential is read', async () => {
      const task = { ...getTask(), runAs };
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      const bulkUpdateSchedulesSpy = jest
        .spyOn(taskScheduling, 'bulkUpdateSchedules')
        .mockResolvedValue({ tasks: [task], errors: [] });
      mockTaskStore.schedule.mockRejectedValueOnce({ statusCode: 409 });
      mockTaskStore.getCredential.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError('task', 'my-foo-id')
      );

      const result = await taskScheduling.ensureScheduled(task);

      expect(bulkUpdateSchedulesSpy).toHaveBeenCalledWith(
        ['my-foo-id'],
        { interval: '1m' },
        undefined
      );
      expect(result.id).toEqual('my-foo-id');
    });

    test('ensureScheduled throws when the credential of the existing task cannot be read', async () => {
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      const bulkUpdateSchedulesSpy = jest.spyOn(taskScheduling, 'bulkUpdateSchedules');
      mockTaskStore.schedule.mockRejectedValueOnce({ statusCode: 409 });
      mockTaskStore.getCredential.mockRejectedValueOnce(new Error('Failure'));

      await expect(taskScheduling.ensureScheduled({ ...getTask(), runAs })).rejects.toThrow(
        'Failure'
      );
      expect(bulkUpdateSchedulesSpy).not.toHaveBeenCalled();
    });
  });

  describe('bulkEnable', () => {
    const id = '01ddff11-e88a-4d13-bc4e-256164e755e2';
    beforeEach(() => {
      mockTaskStore.bulkUpdate.mockImplementation(() =>
        Promise.resolve([{ tag: 'ok', value: taskManagerMock.createTask() }])
      );
    });

    test('should split search on chunks when input ids array too large', async () => {
      mockTaskStore.bulkGet.mockResolvedValue([]);
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);

      await taskScheduling.bulkEnable(Array.from({ length: 1250 }), false);

      expect(mockTaskStore.bulkGet).toHaveBeenCalledTimes(13);
    });

    test('should transform response into correct format', async () => {
      const successfulTask = taskManagerMock.createTask({
        id: 'task-1',
        enabled: false,
        schedule: { interval: '1h' },
      });
      const failedToUpdateTask = taskManagerMock.createTask({
        id: 'task-2',
        enabled: false,
        schedule: { interval: '1h' },
      });
      mockTaskStore.bulkUpdate.mockImplementation(() =>
        Promise.resolve([
          { tag: 'ok', value: successfulTask },
          {
            tag: 'err',
            error: {
              type: 'task',
              id: failedToUpdateTask.id,
              error: {
                statusCode: 400,
                error: 'fail',
                message: 'fail',
              },
            },
          },
        ])
      );
      mockTaskStore.bulkGet.mockResolvedValue([asOk(successfulTask), asOk(failedToUpdateTask)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      const result = await taskScheduling.bulkEnable([successfulTask.id, failedToUpdateTask.id]);

      expect(result).toEqual({
        tasks: [successfulTask],
        errors: [
          {
            type: 'task',
            id: failedToUpdateTask.id,
            error: {
              statusCode: 400,
              error: 'fail',
              message: 'fail',
            },
          },
        ],
      });
    });

    test('should not enable task if it is already enabled', async () => {
      const task = taskManagerMock.createTask({ id, enabled: true, schedule: { interval: '3h' } });

      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkEnable([id]);

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0][0];

      expect(bulkUpdatePayload).toHaveLength(0);
    });

    test('should set runAt and scheduledAt if runSoon is true', async () => {
      const task = taskManagerMock.createTask({
        id,
        enabled: false,
        schedule: { interval: '3h' },
        runAt: new Date('1969-09-13T21:33:58.285Z'),
        scheduledAt: new Date('1969-09-10T21:33:58.285Z'),
      });
      mockTaskStore.bulkUpdate.mockImplementation(() =>
        Promise.resolve([{ tag: 'ok', value: task }])
      );
      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkEnable([id]);

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0][0];

      expect(bulkUpdatePayload).toEqual([
        {
          ...task,
          enabled: true,
          runAt: new Date('1970-01-01T00:00:00.000Z'),
          scheduledAt: new Date('1970-01-01T00:00:00.000Z'),
        },
      ]);
    });

    test('should not set runAt and scheduledAt if runSoon is false', async () => {
      const task = taskManagerMock.createTask({
        id,
        enabled: false,
        schedule: { interval: '3h' },
        runAt: new Date('1969-09-13T21:33:58.285Z'),
        scheduledAt: new Date('1969-09-10T21:33:58.285Z'),
      });
      mockTaskStore.bulkUpdate.mockImplementation(() =>
        Promise.resolve([{ tag: 'ok', value: task }])
      );
      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkEnable([id], false);

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0][0];

      expect(bulkUpdatePayload).toEqual([
        {
          ...task,
          enabled: true,
        },
      ]);
    });

    test('should offset runAt and scheduledAt by no more than 5m if more than one task is enabled', async () => {
      const task = taskManagerMock.createTask({
        id: 'task-1',
        enabled: false,
        schedule: { interval: '3h' },
        runAt: new Date('1969-09-13T21:33:58.285Z'),
        scheduledAt: new Date('1969-09-10T21:33:58.285Z'),
      });
      const task2 = taskManagerMock.createTask({
        id: 'task-2',
        enabled: false,
        schedule: { interval: '3h' },
        runAt: new Date('1969-09-13T21:33:58.285Z'),
        scheduledAt: new Date('1969-09-10T21:33:58.285Z'),
      });
      mockTaskStore.bulkUpdate.mockImplementation(() =>
        Promise.resolve([{ tag: 'ok', value: task }])
      );
      mockTaskStore.bulkGet.mockResolvedValue([asOk(task), asOk(task2)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkEnable([task.id, task2.id]);

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0][0];

      expect(bulkUpdatePayload.length).toBe(2);

      // When more than one task is enabled, every task is jittered (no task runs immediately).
      for (const payload of bulkUpdatePayload) {
        const sourceTask = payload.id === task.id ? task : task2;
        expect(omit(payload, 'runAt', 'scheduledAt')).toEqual({
          ...omit(sourceTask, 'runAt', 'scheduledAt'),
          enabled: true,
        });
        const { runAt, scheduledAt } = payload;
        expect(runAt.getTime()).toEqual(scheduledAt.getTime());
        expect(runAt.getTime()).toBeGreaterThanOrEqual(1);
        expect(runAt.getTime()).toBeLessThanOrEqual(5 * 60 * 1000);
      }
    });

    test('should call store bulk update with request when provided', async () => {
      const task = taskManagerMock.createTask({
        id,
        enabled: false,
        schedule: { interval: '3h' },
      });
      mockTaskStore.bulkUpdate.mockImplementation(() =>
        Promise.resolve([{ tag: 'ok', value: task }])
      );
      const mockRequest = httpServerMock.createKibanaRequest();
      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkEnable([id], false, { request: mockRequest });

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0];

      expect(bulkUpdatePayload).toEqual([
        [
          {
            ...task,
            enabled: true,
          },
        ],
        {
          validate: false,
          mergeAttributes: undefined,
          options: { request: mockRequest },
        },
      ]);
    });
  });

  describe('bulkDisable', () => {
    const id = '01ddff11-e88a-4d13-bc4e-256164e755e2';
    beforeEach(() => {
      mockTaskStore.bulkUpdate.mockImplementation(() =>
        Promise.resolve([{ tag: 'ok', value: taskManagerMock.createTask() }])
      );
    });

    test('should split search on chunks when input ids array too large', async () => {
      mockTaskStore.bulkGet.mockResolvedValue([]);
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);

      await taskScheduling.bulkDisable(Array.from({ length: 1250 }));

      expect(mockTaskStore.bulkGet).toHaveBeenCalledTimes(13);
    });

    test('should transform response into correct format', async () => {
      const successfulTask = taskManagerMock.createTask({
        id: 'task-1',
        enabled: false,
        schedule: { interval: '1h' },
      });
      const failedToUpdateTask = taskManagerMock.createTask({
        id: 'task-2',
        enabled: true,
        schedule: { interval: '1h' },
      });
      mockTaskStore.bulkUpdate.mockImplementation(() =>
        Promise.resolve([
          { tag: 'ok', value: successfulTask },
          {
            tag: 'err',
            error: {
              type: 'task',
              id: failedToUpdateTask.id,
              error: {
                statusCode: 400,
                error: 'fail',
                message: 'fail',
              },
            },
          },
        ])
      );
      mockTaskStore.bulkGet.mockResolvedValue([asOk(successfulTask), asOk(failedToUpdateTask)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      const result = await taskScheduling.bulkDisable([successfulTask.id, failedToUpdateTask.id]);

      expect(result).toEqual({
        tasks: [successfulTask],
        errors: [
          {
            type: 'task',
            id: failedToUpdateTask.id,
            error: {
              statusCode: 400,
              error: 'fail',
              message: 'fail',
            },
          },
        ],
      });
    });

    test('should not disable task if it is already disabled', async () => {
      const task = taskManagerMock.createTask({ id, enabled: false, schedule: { interval: '3h' } });

      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkDisable([id]);

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0][0];

      expect(bulkUpdatePayload).toHaveLength(0);
    });

    test('should call store bulk update with request when provided', async () => {
      const task = taskManagerMock.createTask({
        id,
        enabled: true,
        schedule: { interval: '3h' },
      });
      mockTaskStore.bulkUpdate.mockImplementation(() =>
        Promise.resolve([{ tag: 'ok', value: task }])
      );
      const mockRequest = httpServerMock.createKibanaRequest();
      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkDisable([id], false, { request: mockRequest });

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0];

      expect(bulkUpdatePayload).toEqual([
        [
          {
            ...task,
            enabled: false,
          },
        ],
        {
          validate: false,
          mergeAttributes: undefined,
          options: { request: mockRequest },
        },
      ]);
    });
  });

  describe('bulkUpdateState', () => {
    const id = '01ddff11-e88a-4d13-bc4e-256164e755e2';
    beforeEach(() => {
      mockTaskStore.bulkUpdate.mockImplementation(() =>
        Promise.resolve([{ tag: 'ok', value: taskManagerMock.createTask() }])
      );
    });

    test('should split search on chunks when input ids array too large', async () => {
      mockTaskStore.bulkGet.mockResolvedValue([]);
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);

      await taskScheduling.bulkUpdateState(Array.from({ length: 1250 }), jest.fn());

      expect(mockTaskStore.bulkGet).toHaveBeenCalledTimes(13);
    });

    test('should transform response into correct format', async () => {
      const successfulTask = taskManagerMock.createTask({
        id: 'task-1',
        enabled: false,
        schedule: { interval: '1h' },
        state: {
          'hello i am a state that has been modified': "not really but we're going to pretend",
        },
      });
      const failedToUpdateTask = taskManagerMock.createTask({
        id: 'task-2',
        enabled: true,
        schedule: { interval: '1h' },
        state: { 'this state is unchangeable': 'none shall update me' },
      });
      mockTaskStore.bulkUpdate.mockImplementation(() =>
        Promise.resolve([
          { tag: 'ok', value: successfulTask },
          {
            tag: 'err',
            error: {
              type: 'task',
              id: failedToUpdateTask.id,
              error: {
                statusCode: 400,
                error: 'fail',
                message: 'fail',
              },
            },
          },
        ])
      );
      mockTaskStore.bulkGet.mockResolvedValue([asOk(successfulTask), asOk(failedToUpdateTask)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      const result = await taskScheduling.bulkUpdateState(
        [successfulTask.id, failedToUpdateTask.id],
        jest.fn()
      );

      expect(result).toEqual({
        tasks: [successfulTask],
        errors: [
          {
            type: 'task',
            id: failedToUpdateTask.id,
            error: {
              statusCode: 400,
              error: 'fail',
              message: 'fail',
            },
          },
        ],
      });
    });

    test('should execute updater function on tasks', async () => {
      const task = taskManagerMock.createTask({
        id,
        enabled: false,
        schedule: { interval: '3h' },
        runAt: new Date('1969-09-13T21:33:58.285Z'),
        scheduledAt: new Date('1969-09-10T21:33:58.285Z'),
        state: { removeMe: 'please remove me i dont like being in this task manager state' },
      });
      const updaterFn = jest.fn((state) => {
        return {
          ...omit(state, 'removeMe'),
          expectedValue: 'HELLO I AM AN EXPECTED VALUE IT IS VERY NICE TO MEET YOU',
        };
      });
      mockTaskStore.bulkUpdate.mockImplementation(() =>
        Promise.resolve([{ tag: 'ok', value: task }])
      );
      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkUpdateState([id], updaterFn);

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0][0];

      expect(bulkUpdatePayload).toMatchInlineSnapshot(`
        Array [
          Object {
            "attempts": 0,
            "enabled": false,
            "id": "01ddff11-e88a-4d13-bc4e-256164e755e2",
            "ownerId": "123",
            "params": Object {
              "hello": "world",
            },
            "retryAt": null,
            "runAt": 1969-09-13T21:33:58.285Z,
            "schedule": Object {
              "interval": "3h",
            },
            "scheduledAt": 1969-09-10T21:33:58.285Z,
            "scope": undefined,
            "startedAt": null,
            "state": Object {
              "expectedValue": "HELLO I AM AN EXPECTED VALUE IT IS VERY NICE TO MEET YOU",
            },
            "status": "idle",
            "taskType": "foo",
            "user": undefined,
            "version": "123",
          },
        ]
      `);
    });
  });

  describe('bulkUpdateParams', () => {
    const id = '01ddff11-e88a-4d13-bc4e-256164e755e2';
    const keyedTask = taskManagerMock.createTask({
      id,
      version: 'WzEsMV0=',
      status: TaskStatus.Idle,
      schedule: { interval: '3h' },
      params: { workflowId: 'wf-1', definitionHash: 'previous' },
      apiKey: 'decrypted-key',
      userScope: { apiKeyId: 'key-id', spaceId: asSpaceId('default'), apiKeyCreatedByUser: false },
    });
    const nextParams = { workflowId: 'wf-1', definitionHash: 'next' };
    const setParams = jest.fn();

    const written = (taskId = id) =>
      asOk({ id: taskId, version: 'WzIsMV0=', params: nextParams }) as never;
    const writeConflict = (taskId = id) =>
      asErr({
        type: 'task',
        id: taskId,
        status: 409,
        error: { type: 'version_conflict_engine_exception', reason: 'conflict' },
      }) as never;

    beforeEach(() => {
      // Mock implementations are reset before each test, so it is set here.
      setParams.mockReset().mockImplementation((params) => ({ ...params, definitionHash: 'next' }));
      mockTaskStore.bulkGet.mockReset();
      mockTaskStore.bulkPartialUpdate.mockReset();
    });

    test('writes only the params of a task with an API key, version-checked', async () => {
      mockTaskStore.bulkGet.mockResolvedValue([asOk(keyedTask)]);
      mockTaskStore.bulkPartialUpdate.mockResolvedValue([written()]);

      const result = await new TaskScheduling(taskSchedulingOpts).bulkUpdateParams([id], setParams);

      expect(mockTaskStore.bulkPartialUpdate).toHaveBeenCalledWith([
        { id, version: keyedTask.version, params: nextParams },
      ]);
      expect(mockTaskStore.bulkUpdate).not.toHaveBeenCalled();
      expect(result).toEqual({ updated: [id], errors: [] });
    });

    test('runs the mapper once per task it reads', async () => {
      mockTaskStore.bulkGet.mockResolvedValue([asOk(keyedTask)]);
      mockTaskStore.bulkPartialUpdate.mockResolvedValue([written()]);

      await new TaskScheduling(taskSchedulingOpts).bulkUpdateParams([id], setParams);

      expect(setParams).toHaveBeenCalledTimes(1);
      expect(setParams).toHaveBeenCalledWith(keyedTask.params, id);
    });

    test.each([TaskStatus.Idle, TaskStatus.Running, TaskStatus.Claiming])(
      'updates a task that is %s',
      async (status) => {
        mockTaskStore.bulkGet.mockResolvedValue([asOk({ ...keyedTask, status })]);
        mockTaskStore.bulkPartialUpdate.mockResolvedValue([written()]);

        const result = await new TaskScheduling(taskSchedulingOpts).bulkUpdateParams(
          [id],
          setParams
        );

        expect(mockTaskStore.bulkPartialUpdate).toHaveBeenCalledWith([
          { id, version: keyedTask.version, params: nextParams },
        ]);
        expect(result.updated).toEqual([id]);
      }
    );

    test('does not touch a failed task, or one the mapper leaves alone', async () => {
      const other = '11ddff11-e88a-4d13-bc4e-256164e755e2';
      mockTaskStore.bulkGet.mockResolvedValue([
        asOk({ ...keyedTask, status: TaskStatus.Failed }),
        asOk({ ...keyedTask, id: other }),
      ]);
      mockTaskStore.bulkPartialUpdate.mockResolvedValue([]);

      const result = await new TaskScheduling(taskSchedulingOpts).bulkUpdateParams(
        [id, other],
        (params, taskId) => (taskId === id ? setParams(params) : undefined)
      );

      expect(setParams).not.toHaveBeenCalled();
      expect(mockTaskStore.bulkPartialUpdate).toHaveBeenCalledWith([]);
      expect(result).toEqual({ updated: [], errors: [] });
    });

    test('reads the task again after a version conflict and maps the fresh params', async () => {
      const refreshed = {
        ...keyedTask,
        version: 'WzMsMV0=',
        params: { workflowId: 'wf-1', definitionHash: 'newer' },
      };
      mockTaskStore.bulkGet
        .mockResolvedValueOnce([asOk(keyedTask)])
        .mockResolvedValueOnce([asOk(refreshed)]);
      mockTaskStore.bulkPartialUpdate
        .mockResolvedValueOnce([writeConflict()])
        .mockResolvedValueOnce([written()]);

      const result = await new TaskScheduling(taskSchedulingOpts).bulkUpdateParams([id], setParams);

      expect(setParams).toHaveBeenNthCalledWith(2, refreshed.params, id);
      expect(mockTaskStore.bulkPartialUpdate).toHaveBeenLastCalledWith([
        { id, version: refreshed.version, params: nextParams },
      ]);
      expect(result).toEqual({ updated: [id], errors: [] });
    });

    test('reports a conflict that is still there after the retries', async () => {
      mockTaskStore.bulkGet.mockResolvedValue([asOk(keyedTask)]);
      mockTaskStore.bulkPartialUpdate.mockResolvedValue([writeConflict()]);

      const result = await new TaskScheduling(taskSchedulingOpts).bulkUpdateParams([id], setParams);

      expect(mockTaskStore.bulkPartialUpdate).toHaveBeenCalledTimes(3);
      expect(result.updated).toEqual([]);
      expect(result.errors).toEqual([expect.objectContaining({ id, statusCode: 409 })]);
    });

    test('reports a task that cannot be read, and a write that fails', async () => {
      const unreadable = '11ddff11-e88a-4d13-bc4e-256164e755e2';
      mockTaskStore.bulkGet.mockResolvedValue([
        asOk(keyedTask),
        asErr({
          id: unreadable,
          type: 'task',
          error: { statusCode: 404, error: 'Not Found', message: 'not found' },
        }) as never,
      ]);
      mockTaskStore.bulkPartialUpdate.mockResolvedValue([
        asErr({
          type: 'task',
          id,
          status: 500,
          error: { type: 'mapper_parsing_exception', reason: 'boom' },
        }) as never,
      ]);

      const result = await new TaskScheduling(taskSchedulingOpts).bulkUpdateParams(
        [id, unreadable],
        setParams
      );

      expect(result.updated).toEqual([]);
      expect(result.errors).toEqual(
        expect.arrayContaining([
          { id: unreadable, statusCode: 404, message: 'not found' },
          { id, statusCode: 500, message: 'boom' },
        ])
      );
    });
  });

  describe('bulkUpdateSchedules', () => {
    const id = '01ddff11-e88a-4d13-bc4e-256164e755e2';
    const rruleScheduleExample24h = {
      rrule: {
        freq: 3, // Daily
        interval: 1,
        tzid: 'UTC',
      },
    };

    beforeEach(() => {
      mockTaskStore.bulkUpdate.mockImplementation(() =>
        Promise.resolve([{ tag: 'ok', value: taskManagerMock.createTask() }])
      );
    });

    test('should split search on chunks when input ids array too large', async () => {
      mockTaskStore.bulkGet.mockResolvedValue([]);
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);

      await taskScheduling.bulkUpdateSchedules(Array.from({ length: 1250 }), { interval: '1h' });

      expect(mockTaskStore.bulkGet).toHaveBeenCalledTimes(13);
    });

    test('should transform response into correct format', async () => {
      const successfulTask = taskManagerMock.createTask({
        id: 'task-1',
        schedule: { interval: '1h' },
      });
      const failedToUpdateTask = taskManagerMock.createTask({
        id: 'task-2',
        schedule: { interval: '1h' },
      });
      mockTaskStore.bulkUpdate.mockImplementation(() =>
        Promise.resolve([
          { tag: 'ok', value: successfulTask },
          {
            tag: 'err',
            error: {
              type: 'task',
              id: failedToUpdateTask.id,
              error: {
                statusCode: 400,
                error: 'fail',
                message: 'fail',
              },
            },
          },
        ])
      );
      mockTaskStore.bulkGet.mockResolvedValue([asOk(successfulTask), asOk(failedToUpdateTask)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      const result = await taskScheduling.bulkUpdateSchedules(
        [successfulTask.id, failedToUpdateTask.id],
        { interval: '1h' }
      );

      expect(result).toEqual({
        tasks: [successfulTask],
        errors: [
          {
            type: 'task',
            id: failedToUpdateTask.id,
            error: {
              statusCode: 400,
              error: 'fail',
              message: 'fail',
            },
          },
        ],
      });
    });

    test('should not update task if new schedule is equal to previous using interval', async () => {
      const task = taskManagerMock.createTask({ id, schedule: { interval: '3h' } });

      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkUpdateSchedules([id], { interval: '3h' });

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0][0];

      expect(bulkUpdatePayload).toHaveLength(0);
    });

    test('should update task if new schedule is equal to previous and regenerateApiKey is requested', async () => {
      const task = taskManagerMock.createTask({ id, schedule: { interval: '3h' } });
      const mockRequest = httpServerMock.createKibanaRequest();

      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkUpdateSchedules(
        [id],
        { interval: '3h' },
        {
          request: mockRequest,
          regenerateApiKey: true,
        }
      );

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0];

      expect(bulkUpdatePayload).toEqual([
        [task],
        {
          validate: false,
          mergeAttributes: false,
          options: { request: mockRequest, regenerateApiKey: true },
        },
      ]);
    });

    test('should not update running task if regenerateApiKey is requested', async () => {
      const task = taskManagerMock.createTask({
        id,
        schedule: { interval: '3h' },
        status: TaskStatus.Running,
      });
      const mockRequest = httpServerMock.createKibanaRequest();

      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkUpdateSchedules(
        [id],
        { interval: '3h' },
        {
          request: mockRequest,
          regenerateApiKey: true,
        }
      );

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0][0];

      expect(bulkUpdatePayload).toHaveLength(0);
    });

    test('should not update running task if regenerateApiKey is not requested', async () => {
      const task = taskManagerMock.createTask({
        id,
        schedule: { interval: '3h' },
        status: TaskStatus.Running,
      });

      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkUpdateSchedules([id], { interval: '5h' });

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0][0];

      expect(bulkUpdatePayload).toHaveLength(0);
    });

    test('should update running task if regenerateApiKey is requested and includeRunningTasks is true', async () => {
      const task = taskManagerMock.createTask({
        id,
        schedule: { interval: '3h' },
        status: TaskStatus.Running,
      });
      const mockRequest = httpServerMock.createKibanaRequest();

      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkUpdateSchedules(
        [id],
        { interval: '3h' },
        {
          request: mockRequest,
          regenerateApiKey: true,
          includeRunningTasks: true,
        }
      );

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0];

      expect(bulkUpdatePayload).toEqual([
        [task],
        {
          validate: false,
          mergeAttributes: false,
          // `includeRunningTasks` scopes which tasks are updated and must not leak into the
          // ApiKeyOptions forwarded to the store.
          options: { request: mockRequest, regenerateApiKey: true },
        },
      ]);
    });

    test('should update running task schedule without changing runAt if includeRunningTasks is true', async () => {
      const runAt = new Date('2024-01-01T10:00:00.000Z');
      const task = taskManagerMock.createTask({
        id,
        schedule: { interval: '3h' },
        status: TaskStatus.Running,
        runAt,
      });

      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkUpdateSchedules(
        [id],
        { interval: '5h' },
        { includeRunningTasks: true }
      );

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0][0];

      expect(bulkUpdatePayload).toEqual([{ ...task, schedule: { interval: '5h' } }]);
      expect(bulkUpdatePayload[0].runAt).toBe(runAt);
    });

    test('should update claiming task schedule without changing runAt if includeRunningTasks is true', async () => {
      const runAt = new Date('2024-01-01T10:00:00.000Z');
      const task = taskManagerMock.createTask({
        id,
        schedule: { interval: '3h' },
        status: TaskStatus.Claiming,
        runAt,
      });

      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkUpdateSchedules(
        [id],
        { interval: '5h' },
        { includeRunningTasks: true }
      );

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0][0];

      expect(bulkUpdatePayload).toEqual([{ ...task, schedule: { interval: '5h' } }]);
      expect(bulkUpdatePayload[0].runAt).toBe(runAt);
    });

    test('should not update failed task even if includeRunningTasks is true', async () => {
      const task = taskManagerMock.createTask({
        id,
        schedule: { interval: '3h' },
        status: TaskStatus.Failed,
      });

      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkUpdateSchedules(
        [id],
        { interval: '5h' },
        { includeRunningTasks: true }
      );

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0][0];

      expect(bulkUpdatePayload).toHaveLength(0);
    });

    test('should not update task if new schedule is equal to previous using rrule', async () => {
      const task = taskManagerMock.createTask({
        id,
        schedule: rruleScheduleExample24h,
      });

      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkUpdateSchedules([id], rruleScheduleExample24h);

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0][0];

      expect(bulkUpdatePayload).toHaveLength(0);
    });

    test('should postpone task run if new interval is greater than previous', async () => {
      // task set to be run in 3hrs from now
      const runInThreeHrs = new Date(Date.now() + moment.duration(3, 'hours').asMilliseconds());
      const task = taskManagerMock.createTask({
        id,
        schedule: { interval: '3h' },
        runAt: runInThreeHrs,
      });

      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkUpdateSchedules([id], { interval: '5h' });

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0][0];

      expect(bulkUpdatePayload).toHaveLength(1);
      expect(bulkUpdatePayload[0]).toHaveProperty('schedule', { interval: '5h' });
      // if tasks updated with schedule interval of '5h' and previous interval was 3h, task will be scheduled to run in 2 hours later
      expect(bulkUpdatePayload[0].runAt.getTime() - runInThreeHrs.getTime()).toBe(
        moment.duration(2, 'hours').asMilliseconds()
      );
    });

    test('should postpone task run if new rrule is greater than previous interval', async () => {
      const task = taskManagerMock.createTask({
        id,
        schedule: { interval: '3h' },
      });

      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkUpdateSchedules([id], rruleScheduleExample24h);

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0][0];

      expect(bulkUpdatePayload).toHaveLength(1);
      expect(bulkUpdatePayload[0]).toHaveProperty('schedule', rruleScheduleExample24h);
      expect(bulkUpdatePayload[0].runAt.getTime()).toBe(
        moment.duration(24, 'hours').asMilliseconds()
      );
    });

    test('should postpone task run if new interval is greater than previous rrule', async () => {
      const task = taskManagerMock.createTask({
        id,
        schedule: rruleScheduleExample24h,
      });

      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkUpdateSchedules([id], { interval: '25h' });

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0][0];

      expect(bulkUpdatePayload).toHaveLength(1);
      expect(bulkUpdatePayload[0]).toHaveProperty('schedule', { interval: '25h' });

      // last run(moment) + 25h
      expect(bulkUpdatePayload[0].runAt.getTime()).toBe(
        moment.duration(25, 'hours').asMilliseconds()
      );
    });

    test('should set task run sooner if new interval is lesser than previous', async () => {
      // task set to be run in one 2hrs from now
      const runInThreeHrs = new Date(Date.now() + moment.duration(3, 'hours').asMilliseconds());
      const task = taskManagerMock.createTask({
        id,
        schedule: { interval: '3h' },
        runAt: runInThreeHrs,
      });

      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkUpdateSchedules([id], { interval: '2h' });

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0][0];
      expect(bulkUpdatePayload[0]).toHaveProperty('schedule', { interval: '2h' });
      // if tasks updated with schedule interval of '2h' and previous interval was 3h, task will be scheduled to run in 1 hour sooner
      expect(runInThreeHrs.getTime() - bulkUpdatePayload[0].runAt.getTime()).toBe(
        moment.duration(1, 'hour').asMilliseconds()
      );
    });

    test('should set task run sooner if new rrule is lesser than previous interval', async () => {
      const task = taskManagerMock.createTask({
        id,
        schedule: { interval: '2d' },
      });

      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkUpdateSchedules([id], rruleScheduleExample24h);

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0][0];
      expect(bulkUpdatePayload[0]).toHaveProperty('schedule', rruleScheduleExample24h);
      expect(bulkUpdatePayload[0].runAt.getTime()).toBe(
        moment.duration(24, 'hour').asMilliseconds()
      );
    });

    test('should set task run sooner if new interval is lesser than previous rrule', async () => {
      const task = taskManagerMock.createTask({
        id,
        schedule: rruleScheduleExample24h,
      });

      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkUpdateSchedules([id], { interval: '12h' });

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0][0];
      expect(bulkUpdatePayload[0]).toHaveProperty('schedule', { interval: '12h' });
      expect(bulkUpdatePayload[0].runAt.getTime()).toBe(
        moment.duration(12, 'hour').asMilliseconds()
      );
    });

    test('should set task run to now if time that passed from last run is greater than new interval', async () => {
      // task scheduled now - 1h. With interval of '2h' the next run is in one hour(hwich is <30m).
      const minusOneHour = new Date(Date.now() - moment.duration(1, 'hour').asMilliseconds());
      const task = taskManagerMock.createTask({
        id,
        schedule: { interval: '2h' },
        scheduledAt: minusOneHour,
      });

      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkUpdateSchedules([id], { interval: '30m' });

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0][0];
      expect(bulkUpdatePayload[0]).toHaveProperty('schedule', { interval: '30m' });

      // if time that passed from last task run is greater than new interval, task should be set to run at now time
      expect(bulkUpdatePayload[0].runAt.getTime()).toBeLessThanOrEqual(Date.now());
    });

    test('should set task run to now if time that passed from last run is greater than new rrule', async () => {
      // last run yesterday. With interval of '3d', runAt is in 2 days.
      const yesterday = new Date(Date.now() - moment.duration(1, 'days').asMilliseconds());
      const task = taskManagerMock.createTask({
        id,
        schedule: { interval: '3d' },
        scheduledAt: yesterday,
      });

      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      await taskScheduling.bulkUpdateSchedules([id], rruleScheduleExample24h);

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0][0];
      expect(bulkUpdatePayload[0]).toHaveProperty('schedule', rruleScheduleExample24h);

      // if time that passed from last task run is greater than new interval, task should be set to run at now time
      expect(bulkUpdatePayload[0].runAt.getTime()).toBeLessThanOrEqual(
        moment.duration(1, 'days').asMilliseconds()
      );
    });

    test('should call store bulk update with request when provided', async () => {
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      const task = taskManagerMock.createTask({
        id,
        schedule: rruleScheduleExample24h,
      });

      const mockRequest = httpServerMock.createKibanaRequest();
      mockTaskStore.bulkGet.mockResolvedValue([asOk(task)]);

      await taskScheduling.bulkUpdateSchedules(
        [id],
        { interval: '12h' },
        {
          request: mockRequest,
        }
      );

      const bulkUpdatePayload = mockTaskStore.bulkUpdate.mock.calls[0];

      expect(bulkUpdatePayload).toEqual([
        [
          {
            ...task,
            runAt: expect.any(Date),
            schedule: { interval: '12h' },
          },
        ],
        {
          validate: false,
          mergeAttributes: false,
          options: { request: mockRequest },
        },
      ]);
    });
  });

  describe('runSoon', () => {
    test.each([
      [TaskPriority.Standard, TaskPriority.UserInteractive, TaskPriority.UserInteractive],
      [TaskPriority.UserInteractive, TaskPriority.Standard, TaskPriority.Standard],
      [TaskPriority.UserInteractive, undefined, TaskPriority.UserInteractive],
    ])('updates priority from %s with override %s to %s', async (priority, override, expected) => {
      const task = taskManagerMock.createTask({
        taskType: 'priorityOverride',
        status: TaskStatus.Idle,
        priority,
        version: 'original-version',
      });
      mockTaskStore.get.mockResolvedValueOnce(task);
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);

      await taskScheduling.runSoon(task.id, { priority: override });

      expect(mockTaskStore.update).toHaveBeenCalledTimes(1);
      expect(mockTaskStore.update).toHaveBeenCalledWith(
        {
          ...task,
          priority: expected,
          runAt: new Date(),
          scheduledAt: new Date(),
        },
        { validate: false, refresh: false }
      );
    });

    test.each([TaskStatus.Claiming, TaskStatus.Running])(
      'does not promote a task with status %s',
      async (status) => {
        const task = taskManagerMock.createTask({
          taskType: 'priorityOverride',
          status,
          priority: TaskPriority.Standard,
        });
        mockTaskStore.get.mockResolvedValueOnce(task);
        const taskScheduling = new TaskScheduling(taskSchedulingOpts);

        await expect(
          taskScheduling.runSoon(task.id, { priority: TaskPriority.UserInteractive })
        ).rejects.toBeInstanceOf(TaskAlreadyRunningError);
        expect(mockTaskStore.update).not.toHaveBeenCalled();
      }
    );

    test('rejects a priority override for a task type that has not opted in', async () => {
      const task = taskManagerMock.createTask({ status: TaskStatus.Idle });
      mockTaskStore.get.mockResolvedValueOnce(task);
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);

      await expect(
        taskScheduling.runSoon(task.id, { priority: TaskPriority.UserInteractive })
      ).rejects.toThrow('Task type "foo" does not allow priority overrides');
      expect(mockTaskStore.update).not.toHaveBeenCalled();
    });

    // Opt-in, since a nudged claim can run the task early enough to change what it observes.
    test('does not nudge or force a refresh by default', async () => {
      const id = '01ddff11-e88a-4d13-bc4e-256164e755e2';
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);

      mockTaskStore.get.mockResolvedValueOnce(
        taskManagerMock.createTask({ id, status: TaskStatus.Idle })
      );
      mockTaskStore.update.mockResolvedValueOnce(taskManagerMock.createTask({ id }));

      const result = await taskScheduling.runSoon(id);

      expect(mockTaskStore.update).toHaveBeenCalledWith(
        taskManagerMock.createTask({
          id,
          status: TaskStatus.Idle,
          runAt: expect.any(Date),
          scheduledAt: expect.any(Date),
        }),
        { validate: false, refresh: false }
      );
      expect(result).toEqual({ id, forced: false });
      expect(claimNudgeService.notify).not.toHaveBeenCalled();
      expect(recordClaimNudgeSpy).not.toHaveBeenCalled();
    });

    test('resolves when the task update succeeds', async () => {
      const id = '01ddff11-e88a-4d13-bc4e-256164e755e2';
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);

      mockTaskStore.get.mockResolvedValueOnce(
        taskManagerMock.createTask({ id, status: TaskStatus.Idle })
      );
      mockTaskStore.update.mockResolvedValueOnce(taskManagerMock.createTask({ id }));

      const result = await taskScheduling.runSoon(id, { requestImmediateClaim: true });

      expect(mockTaskStore.update).toHaveBeenCalledWith(
        taskManagerMock.createTask({
          id,
          status: TaskStatus.Idle,
          runAt: expect.any(Date),
          scheduledAt: expect.any(Date),
        }),
        { validate: false, refresh: true }
      );
      expect(mockTaskStore.get).toHaveBeenCalledWith(id);
      expect(result).toEqual({ id, forced: false });
      expect(claimNudgeService.notify).toHaveBeenCalledTimes(1);
      expect(recordClaimNudgeSpy).toHaveBeenCalledWith('run_soon');
    });

    test('runs failed tasks too', async () => {
      const id = '01ddff11-e88a-4d13-bc4e-256164e755e2';
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);

      mockTaskStore.get.mockResolvedValueOnce(
        taskManagerMock.createTask({ id, status: TaskStatus.Failed })
      );
      mockTaskStore.update.mockResolvedValueOnce(taskManagerMock.createTask({ id }));

      const result = await taskScheduling.runSoon(id, { requestImmediateClaim: true });
      expect(mockTaskStore.update).toHaveBeenCalledWith(
        taskManagerMock.createTask({
          id,
          status: TaskStatus.Idle,
          runAt: expect.any(Date),
          scheduledAt: expect.any(Date),
        }),
        { validate: false, refresh: true }
      );
      expect(mockTaskStore.get).toHaveBeenCalledWith(id);
      expect(result).toEqual({ id, forced: false });
      expect(claimNudgeService.notify).toHaveBeenCalledTimes(1);
    });

    test('rejects when the task update fails', async () => {
      const id = '01ddff11-e88a-4d13-bc4e-256164e755e2';
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);

      mockTaskStore.get.mockResolvedValueOnce(
        taskManagerMock.createTask({ id, status: TaskStatus.Idle })
      );
      mockTaskStore.update.mockRejectedValueOnce(500);

      const result = taskScheduling.runSoon(id);
      await expect(result).rejects.toEqual(500);
      expect(taskSchedulingOpts.logger.error).toHaveBeenCalledWith(
        'Failed to update the task (01ddff11-e88a-4d13-bc4e-256164e755e2) for runSoon'
      );
      expect(claimNudgeService.notify).not.toHaveBeenCalled();
    });

    test.each([undefined, { priority: TaskPriority.UserInteractive }])(
      'reports 409 conflicts without throwing (options: %p)',
      async (options) => {
        const id = '01ddff11-e88a-4d13-bc4e-256164e755e2';
        const taskScheduling = new TaskScheduling(taskSchedulingOpts);

        mockTaskStore.get.mockResolvedValueOnce(
          taskManagerMock.createTask({ id, taskType: 'priorityOverride', status: TaskStatus.Idle })
        );
        mockTaskStore.update.mockRejectedValueOnce({ statusCode: 409 });

        const result = await taskScheduling.runSoon(id, options);
        expect(result).toEqual({ id, forced: false, conflict: true });
        expect(taskSchedulingOpts.logger.debug).toHaveBeenCalledWith(
          'Failed to update the task (01ddff11-e88a-4d13-bc4e-256164e755e2) for runSoon due to conflict (409)'
        );
        expect(claimNudgeService.notify).not.toHaveBeenCalled();
      }
    );

    test('rejects when the task is being claimed', async () => {
      const id = '01ddff11-e88a-4d13-bc4e-256164e755e2';
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);

      mockTaskStore.get.mockResolvedValueOnce(
        taskManagerMock.createTask({ id, status: TaskStatus.Claiming })
      );
      mockTaskStore.update.mockRejectedValueOnce(409);

      try {
        await taskScheduling.runSoon(id);
      } catch (error) {
        expect(error).toBeInstanceOf(TaskAlreadyRunningError);
        expect(error.message).toBe(
          'Failed to run task "01ddff11-e88a-4d13-bc4e-256164e755e2" as it is currently running'
        );
      }
    });

    test('rejects with TaskAlreadyRunningError when the task status is "running" and force=false', async () => {
      const id = '01ddff11-e88a-4d13-bc4e-256164e755e2';
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);

      mockTaskStore.get.mockResolvedValueOnce(
        taskManagerMock.createTask({ id, status: TaskStatus.Running })
      );
      mockTaskStore.update.mockRejectedValueOnce(409);

      try {
        await taskScheduling.runSoon(id);
      } catch (error) {
        expect(error).toBeInstanceOf(TaskAlreadyRunningError);
        expect(error.message).toBe(
          'Failed to run task "01ddff11-e88a-4d13-bc4e-256164e755e2" as it is currently running'
        );
      }
    });

    test('rejects with TaskAlreadyRunningError when the task status is "running" and force=true but the task is current in task pool', async () => {
      const id = '01ddff11-e88a-4d13-bc4e-256164e755e2';
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);

      mockTaskStore.get.mockResolvedValueOnce(
        taskManagerMock.createTask({ id, status: TaskStatus.Running })
      );
      mockTaskStore.update.mockRejectedValueOnce(409);
      taskPollingLifecycle.getCurrentTasksInPool.mockReturnValueOnce([id]);

      try {
        await taskScheduling.runSoon(id, true);
      } catch (error) {
        expect(error).toBeInstanceOf(TaskAlreadyRunningError);
        expect(error.message).toBe(
          'Failed to run task "01ddff11-e88a-4d13-bc4e-256164e755e2" as it is currently running and cannot be forced'
        );
      }
    });

    test('updates task when the task status is "running" and force is true and task is not in task pool', async () => {
      const id = '01ddff11-e88a-4d13-bc4e-256164e755e2';
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);

      mockTaskStore.get.mockResolvedValueOnce(
        taskManagerMock.createTask({ id, status: TaskStatus.Running })
      );
      mockTaskStore.update.mockResolvedValueOnce(taskManagerMock.createTask({ id }));
      taskPollingLifecycle.getCurrentTasksInPool.mockReturnValueOnce(['123']);

      const result = await taskScheduling.runSoon(id, { force: true, requestImmediateClaim: true });

      expect(mockTaskStore.update).toHaveBeenCalledWith(
        taskManagerMock.createTask({
          id,
          status: TaskStatus.Idle,
          runAt: expect.any(Date),
          scheduledAt: expect.any(Date),
        }),
        { validate: false, refresh: true }
      );
      expect(mockTaskStore.get).toHaveBeenCalledWith(id);
      expect(result).toEqual({ id, forced: true });
      expect(claimNudgeService.notify).toHaveBeenCalledTimes(1);
    });

    test('rejects when the task status is Unrecognized', async () => {
      const id = '01ddff11-e88a-4d13-bc4e-256164e755e2';
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);

      mockTaskStore.get.mockResolvedValueOnce(
        taskManagerMock.createTask({ id, status: TaskStatus.Unrecognized })
      );
      mockTaskStore.update.mockRejectedValueOnce(409);

      const result = taskScheduling.runSoon(id);
      await expect(result).rejects.toEqual(
        Error('Failed to run task "01ddff11-e88a-4d13-bc4e-256164e755e2" with status unrecognized')
      );
    });

    test('rejects when the task does not exist', async () => {
      const id = '01ddff11-e88a-4d13-bc4e-256164e755e2';
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);

      mockTaskStore.get.mockRejectedValueOnce(404);

      const result = taskScheduling.runSoon(id);
      await expect(result).rejects.toEqual(404);
    });

    test('awaits persistence and refresh but returns while notification is still pending', async () => {
      const id = 'async-nudge';
      const task = taskManagerMock.createTask({ id, status: TaskStatus.Idle });
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      mockTaskStore.get.mockResolvedValueOnce(task);
      let finishUpdate = () => {};
      mockTaskStore.update.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishUpdate = () => resolve(task);
          })
      );
      let failNotification = (_error: Error) => {};
      claimNudgeService.notify.mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            failNotification = reject;
          })
      );
      const onResult = jest.fn();
      const result = taskScheduling.runSoon(id, { requestImmediateClaim: true }).then(onResult);
      await Promise.resolve();
      await Promise.resolve();
      expect(onResult).not.toHaveBeenCalled();
      expect(claimNudgeService.notify).not.toHaveBeenCalled();
      finishUpdate();
      await result;
      expect(mockTaskStore.update).toHaveBeenCalledWith(expect.anything(), {
        validate: false,
        refresh: true,
      });
      expect(onResult).toHaveBeenCalledWith({ id, forced: false });
      expect(recordClaimNudgeSpy).toHaveBeenCalledTimes(1);
      failNotification(new Error('late notification failure'));
      await Promise.resolve();
      await Promise.resolve();
      expect(taskSchedulingOpts.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('late notification failure')
      );
    });

    test('does not fail the request when the claim nudge notification fails', async () => {
      const id = '01ddff11-e88a-4d13-bc4e-256164e755e2';
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);

      mockTaskStore.get.mockResolvedValueOnce(
        taskManagerMock.createTask({ id, status: TaskStatus.Idle })
      );
      mockTaskStore.update.mockResolvedValueOnce(taskManagerMock.createTask({ id }));
      claimNudgeService.notify.mockRejectedValueOnce(new Error('nudge index unavailable'));

      const result = await taskScheduling.runSoon(id, { requestImmediateClaim: true });

      expect(result).toEqual({ id, forced: false });
      expect(taskSchedulingOpts.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('nudge index unavailable')
      );
    });

    test('does not attempt to notify or force a refresh when no claim nudge service is configured', async () => {
      const id = '01ddff11-e88a-4d13-bc4e-256164e755e2';
      const taskScheduling = new TaskScheduling(omit(taskSchedulingOpts, 'claimNudgeService'));

      mockTaskStore.get.mockResolvedValueOnce(
        taskManagerMock.createTask({ id, status: TaskStatus.Idle })
      );
      mockTaskStore.update.mockResolvedValueOnce(taskManagerMock.createTask({ id }));

      const result = await taskScheduling.runSoon(id);

      expect(result).toEqual({ id, forced: false });
      // No nudge service to assert on, so check telemetry instead.
      expect(recordClaimNudgeSpy).not.toHaveBeenCalled();
      expect(mockTaskStore.update).toHaveBeenCalledWith(expect.anything(), {
        validate: false,
        refresh: false,
      });
    });
  });

  describe('bulkSchedule', () => {
    test('allows scheduling tasks', async () => {
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      const task = {
        taskType: 'foo',
        params: {},
        state: {},
      };
      await taskScheduling.bulkSchedule([task]);
      expect(mockTaskStore.bulkSchedule).toHaveBeenCalled();
      expect(mockTaskStore.bulkSchedule).toHaveBeenCalledWith(
        [
          {
            ...task,
            id: undefined,
            schedule: undefined,
            traceparent: 'parent',
            enabled: true,
            runAt: new Date(),
            scheduledAt: new Date(),
          },
        ],
        undefined
      );
    });

    test('ignores requestImmediateClaim: it neither nudges nor forces a refresh', async () => {
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);

      await taskScheduling.bulkSchedule([{ taskType: 'foo', params: {}, state: {} }], {
        requestImmediateClaim: true,
      });

      expect(mockTaskStore.bulkSchedule).toHaveBeenCalledWith(expect.anything(), undefined);
      expect(claimNudgeService.notify).not.toHaveBeenCalled();
      expect(recordClaimNudgeSpy).not.toHaveBeenCalled();
    });

    test('allows scheduling tasks that are disabled', async () => {
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      const task1 = {
        taskType: 'foo',
        params: {},
        state: {},
      };
      const task2 = {
        taskType: 'foo',
        params: {},
        state: {},
        enabled: false,
      };
      await taskScheduling.bulkSchedule([task1, task2]);
      expect(mockTaskStore.bulkSchedule).toHaveBeenCalled();
      expect(mockTaskStore.bulkSchedule).toHaveBeenCalledWith(
        [
          {
            ...task1,
            id: undefined,
            schedule: undefined,
            traceparent: 'parent',
            enabled: true,
            runAt: new Date(),
            scheduledAt: new Date(),
          },
          {
            ...task2,
            id: undefined,
            schedule: undefined,
            traceparent: 'parent',
            enabled: false,
          },
        ],
        undefined
      );
    });

    test('runs a single recurring task immediately', async () => {
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      const task = {
        taskType: 'foo',
        params: {},
        state: {},
        schedule: { interval: '1m' },
      };
      await taskScheduling.bulkSchedule([task]);

      const bulkSchedulePayload = mockTaskStore.bulkSchedule.mock.calls[0][0];

      expect(bulkSchedulePayload).toEqual([
        {
          ...task,
          id: undefined,
          traceparent: 'parent',
          enabled: true,
          runAt: new Date(),
          scheduledAt: new Date(),
        },
      ]);
    });

    test('jitters every recurring task within min(interval, 5m) when more than one task is scheduled', async () => {
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      const task0 = {
        taskType: 'foo',
        params: {},
        state: {},
        schedule: { interval: '1m' },
      };
      const task1 = {
        taskType: 'foo',
        params: {},
        state: {},
        schedule: { interval: '1m' },
      };
      const task2 = {
        taskType: 'foo',
        params: {},
        state: {},
        schedule: { interval: '1h' },
      };
      await taskScheduling.bulkSchedule([task0, task1, task2]);

      const bulkSchedulePayload = mockTaskStore.bulkSchedule.mock.calls[0][0];

      expect(bulkSchedulePayload.length).toBe(3);

      const inputs = [task0, task1, task2];
      const expectedUpperBounds = [60 * 1000, 60 * 1000, 5 * 60 * 1000];

      bulkSchedulePayload.forEach((payload, idx) => {
        expect(omit(payload, 'runAt', 'scheduledAt')).toEqual({
          ...inputs[idx],
          id: undefined,
          traceparent: 'parent',
          enabled: true,
        });
        const runAt = payload.runAt!.getTime();
        expect(payload.scheduledAt!.getTime()).toBe(runAt);
        expect(runAt).toBeGreaterThanOrEqual(1);
        expect(runAt).toBeLessThanOrEqual(expectedUpperBounds[idx]);
      });
    });

    test('runs ad-hoc tasks immediately without jitter even when scheduled alongside other tasks', async () => {
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      const recurringTask = {
        taskType: 'foo',
        params: {},
        state: {},
        schedule: { interval: '1m' },
      };
      const adHocTask = {
        taskType: 'foo',
        params: {},
        state: {},
      };
      await taskScheduling.bulkSchedule([recurringTask, adHocTask]);

      const bulkSchedulePayload = mockTaskStore.bulkSchedule.mock.calls[0][0];

      expect(bulkSchedulePayload.length).toBe(2);

      // Recurring task is now jittered since there is more than one task.
      expect(omit(bulkSchedulePayload[0], 'runAt', 'scheduledAt')).toEqual({
        ...recurringTask,
        id: undefined,
        traceparent: 'parent',
        enabled: true,
      });
      const recurringRunAt = bulkSchedulePayload[0].runAt!.getTime();
      expect(bulkSchedulePayload[0].scheduledAt!.getTime()).toBe(recurringRunAt);
      expect(recurringRunAt).toBeGreaterThanOrEqual(1);
      expect(recurringRunAt).toBeLessThanOrEqual(60 * 1000);

      // Ad-hoc task still runs immediately because addJitter returns "now" when there is no interval.
      expect(bulkSchedulePayload[1]).toEqual({
        ...adHocTask,
        id: undefined,
        schedule: undefined,
        traceparent: 'parent',
        enabled: true,
        runAt: new Date(),
        scheduledAt: new Date(),
      });
    });

    test('does not jitter disabled tasks even if they have an interval schedule', async () => {
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      const task = {
        taskType: 'foo',
        params: {},
        state: {},
        schedule: { interval: '1h' },
        enabled: false,
      };
      await taskScheduling.bulkSchedule([task]);

      const bulkSchedulePayload = mockTaskStore.bulkSchedule.mock.calls[0][0];

      expect(bulkSchedulePayload).toEqual([
        {
          ...task,
          id: undefined,
          traceparent: 'parent',
          enabled: false,
        },
      ]);
    });

    test('doesnt allow naively rescheduling existing tasks that have already been scheduled', async () => {
      const taskScheduling = new TaskScheduling(taskSchedulingOpts);
      mockTaskStore.bulkSchedule.mockRejectedValueOnce({
        statusCode: 409,
      });

      return expect(
        taskScheduling.bulkSchedule([
          {
            id: 'my-foo-id',
            taskType: 'foo',
            params: {},
            state: {},
          },
        ])
      ).rejects.toMatchObject({
        statusCode: 409,
      });
    });
  });
});

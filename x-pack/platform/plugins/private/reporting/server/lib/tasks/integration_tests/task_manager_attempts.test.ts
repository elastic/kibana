/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createRootWithCorePlugins,
  createTestServers,
  type TestElasticsearchUtils,
} from '@kbn/core-test-helpers-kbn-server';
import type {
  ConcreteTaskInstance,
  RruleSchedule,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import {
  calculateNextRunAtFromSchedule,
  createTaskRunError,
  TaskErrorSource,
  throwRetryableError,
} from '@kbn/task-manager-plugin/server';
import { TaskManagerPlugin } from '@kbn/task-manager-plugin/server/plugin';
import type { TaskClaimingOpts } from '@kbn/task-manager-plugin/server/queries/task_claiming';
import { Frequency } from '@kbn/rrule';
import { isNewAttempt, type RenderRetryState } from '../render_retry';

const mockTaskType = 'reporting:attempts-contract';
const mockRun = jest.fn();
const mockRuns: Array<Pick<ConcreteTaskInstance, 'attempts' | 'state'>> = [];

jest.mock('@kbn/task-manager-plugin/server/queries/task_claiming', () => {
  const actual = jest.requireActual('@kbn/task-manager-plugin/server/queries/task_claiming');
  return {
    ...actual,
    TaskClaiming: jest.fn().mockImplementation((opts: TaskClaimingOpts) => {
      // Task types registered after TaskClaiming is created are never claimed.
      opts.definitions.registerTaskDefinitions({
        [mockTaskType]: {
          title: 'Reporting attempt-counting contract',
          maxAttempts: 3,
          createTaskRunner: ({ taskInstance }: { taskInstance: ConcreteTaskInstance }) => ({
            run: async () => {
              mockRuns.push({ attempts: taskInstance.attempts, state: taskInstance.state });
              return mockRun(taskInstance);
            },
          }),
        },
      });
      return new actual.TaskClaiming(opts);
    }),
  };
});

const taskManagerStart = jest.spyOn(TaskManagerPlugin.prototype, 'start');

const waitFor = async (assertion: () => void | Promise<void>, timeoutMs = 60_000) => {
  const giveUpAt = Date.now() + timeoutMs;
  for (;;) {
    try {
      return await assertion();
    } catch (error) {
      if (Date.now() > giveUpAt) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
};

/**
 * `isNewAttempt` reads Task Manager's attempt count and task state, so it relies on Task Manager
 * restarting the count after a `{ runAt }` result and keeping state when a run throws. A capacity
 * hand-back returns the claimed `runAt`, so it relies on Task Manager storing a past `runAt` as is.
 * A scheduled report recognizes its occurrence by the `runAt` it returned, so it relies on Task
 * Manager running the task at exactly that time, and moving it on when a run throws.
 */
describe('Task Manager behavior that report render retries rely on', () => {
  let esServer: TestElasticsearchUtils;
  let root: ReturnType<typeof createRootWithCorePlugins>;
  let taskManager: TaskManagerStartContract;

  beforeAll(async () => {
    const { startES } = createTestServers({
      adjustTimeout: (timeout) => jest.setTimeout(timeout),
      settings: { es: { license: 'trial' } },
    });
    esServer = await startES();
    root = createRootWithCorePlugins({ logging: { root: { level: 'warn' } } }, { oss: false });
    await root.preboot();
    await root.setup();
    await root.start();
    taskManager = taskManagerStart.mock.results[0].value;
  });

  afterAll(async () => {
    await root?.shutdown();
    await esServer?.stop();
  });

  it('counts a hand-back as no attempt, and a failure after it as one', async () => {
    mockRun
      // A hand-back while waiting for render capacity.
      .mockImplementationOnce(() => ({ runAt: new Date(), state: { queued: true } }))
      // An ordinary failure in the run after it.
      .mockImplementationOnce(() => throwRetryableError(new Error('boom'), new Date()))
      .mockImplementationOnce(() => ({ state: {} }));

    await taskManager.schedule({ taskType: mockTaskType, params: {}, state: {} });
    await waitFor(() => expect(mockRuns).toHaveLength(3));

    expect(mockRuns).toEqual([
      { attempts: 1, state: {} },
      { attempts: 1, state: { queued: true } },
      { attempts: 2, state: { queued: true } },
    ]);
    expect(
      mockRuns.map(({ attempts, state }) => isNewAttempt(state as RenderRetryState, attempts))
    ).toEqual([true, false, true]);
  });

  it('keeps a past runAt returned by a hand-back, so the task keeps its queue place', async () => {
    mockRun.mockClear();
    mockRun
      .mockImplementationOnce(({ runAt }: ConcreteTaskInstance) => ({
        runAt,
        state: { queued: true },
      }))
      .mockImplementationOnce(() => ({ state: {} }));
    const runAt = new Date(Date.now() - 5 * 60_000);

    await taskManager.schedule({ taskType: mockTaskType, params: {}, state: {}, runAt });
    await waitFor(() => expect(mockRun).toHaveBeenCalledTimes(2));

    expect(mockRun.mock.calls.map(([task]) => task.runAt)).toEqual([runAt, runAt]);
  });

  describe('a recurring task that hands back or reschedules', () => {
    const schedule: RruleSchedule = { rrule: { freq: Frequency.HOURLY, interval: 1, tzid: 'UTC' } };
    // Set per test, a few minutes ago, so that the next occurrence is not due while the test runs.
    let occurrence: Date;
    let nextOccurrence: Date;

    beforeEach(() => {
      occurrence = new Date(Math.floor(Date.now() / 60_000) * 60_000 - 5 * 60_000);
      nextOccurrence = new Date(occurrence.getTime() + 3_600_000);
    });

    it('keeps its state between runs and takes the explicit runAt the finished run returns', async () => {
      mockRun.mockClear();
      mockRuns.length = 0;
      const occurrenceRunAt = occurrence.getTime();
      mockRun
        // A reschedule moves the task's runAt away from the occurrence.
        .mockImplementationOnce(() => ({
          runAt: new Date(Date.now() + 1_000),
          state: { queued: true, reportId: 'report-1', occurrenceRunAt },
        }))
        // The finished run returns the occurrence's own next runAt, as the scheduled report task does.
        .mockImplementationOnce(() => ({
          state: {},
          runAt: new Date(
            calculateNextRunAtFromSchedule({
              schedule,
              startDate: new Date(occurrenceRunAt),
              previousRunAt: new Date(occurrenceRunAt),
            })
          ),
        }));

      const { id } = await taskManager.schedule({
        taskType: mockTaskType,
        params: {},
        state: {},
        schedule,
        runAt: occurrence,
      });
      await waitFor(() => expect(mockRun).toHaveBeenCalledTimes(2));

      expect(mockRuns[1].state).toEqual({ queued: true, reportId: 'report-1', occurrenceRunAt });
      // The task still exists and its next run is the next occurrence, not shifted by the reschedule.
      await waitFor(async () => {
        const task = await taskManager.get(id!);
        expect(task.state).toEqual({});
        expect(task.runAt).toEqual(nextOccurrence);
      });
    });

    it('runs again at exactly the runAt it returned, also when the result reports an error', async () => {
      mockRun.mockClear();
      mockRuns.length = 0;
      const resumeAt = new Date(Date.now() + 1_234);
      mockRun
        .mockImplementationOnce(() => ({
          runAt: resumeAt,
          state: { reportId: 'report-1', resumeAt: resumeAt.getTime() },
          taskRunError: createTaskRunError(new Error('es'), TaskErrorSource.FRAMEWORK),
        }))
        .mockImplementationOnce(() => ({ state: {}, runAt: new Date(Date.now() + 3_600_000) }));

      await taskManager.schedule({
        taskType: mockTaskType,
        params: {},
        state: {},
        schedule,
        runAt: occurrence,
      });
      await waitFor(() => expect(mockRun).toHaveBeenCalledTimes(2));

      expect(mockRun.mock.calls[1][0].runAt).toEqual(resumeAt);
      expect(mockRuns[1].state).toEqual({ reportId: 'report-1', resumeAt: resumeAt.getTime() });
    });

    it('moves on to the next occurrence with its old state when a run throws', async () => {
      mockRun.mockClear();
      const state = { reportId: 'report-1', resumeAt: occurrence.getTime() };
      mockRun.mockImplementationOnce(() => {
        throw new Error('boom');
      });

      const { id } = await taskManager.schedule({
        taskType: mockTaskType,
        params: {},
        state,
        schedule,
        runAt: occurrence,
      });
      await waitFor(() => expect(mockRun).toHaveBeenCalledTimes(1));

      await waitFor(async () => {
        const task = await taskManager.get(id!);
        // An `hourly` rule without a minute counts from the late start of the run.
        expect(task.runAt.getTime()).toBeGreaterThan(Date.now());
        expect(task.state).toEqual(state);
      });
    });
  });
});

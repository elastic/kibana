/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock, httpServerMock } from '@kbn/core/server/mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { TaskStatus } from '@kbn/task-manager-plugin/server';
import { MAX_PURGE_SINCE_LENGTH, type KnowledgePurgeResult } from '../../common/purge';
import {
  KNOWLEDGE_PURGE_TASK_TYPE,
  RESULT_RETENTION_MS,
  createKnowledgePurgeTasks,
  registerKnowledgePurgeTask,
} from './purge_task';

const SINCE = '2026-01-10T00:00:00.000Z';
const RESULT: KnowledgePurgeResult = {
  since: SINCE,
  deleted: { memory_pages: 3, wiki_pages: 2, decision_trees: 1, investigations: 4 },
  failures: [],
};
const SLOT_0 = 'nightshift-investigations:knowledge-purge:default:0';
const SLOT_1 = 'nightshift-investigations:knowledge-purge:default:1';

interface HeldTask {
  status: TaskStatus;
  state: Record<string, unknown>;
  /** Later is newer; a task scheduled later replaced the earlier one. */
  scheduledAt?: string;
}

const finished: HeldTask = {
  status: TaskStatus.Idle,
  state: { status: 'completed', result: RESULT },
  scheduledAt: '2026-02-01T00:00:00.000Z',
};
const running: HeldTask = {
  status: TaskStatus.Running,
  state: { status: 'running' },
  scheduledAt: '2026-02-01T00:00:00.000Z',
};
const FAILED_MESSAGE = 'The purge failed. Check the Kibana server log for the cause.';

describe('createKnowledgePurgeTasks', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-02-01T00:30:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const setup = (held: Partial<Record<typeof SLOT_0 | typeof SLOT_1, HeldTask>> = {}) => {
    const taskManager = taskManagerMock.createStart();
    taskManager.get.mockImplementation(async (id: string) => {
      const task = held[id as typeof SLOT_0];
      if (!task) throw SavedObjectsErrorHelpers.createGenericNotFoundError();
      const { scheduledAt = '2026-02-01T00:00:00.000Z', ...rest } = task;
      return { id, scheduledAt: new Date(scheduledAt), ...rest } as never;
    });
    return {
      taskManager,
      tasks: createKnowledgePurgeTasks(() => taskManager, loggingSystemMock.createLogger()),
    };
  };

  it('schedules the first purge of a space in slot 0 as the requesting user', async () => {
    const { taskManager, tasks } = setup();
    const request = httpServerMock.createKibanaRequest();

    await expect(tasks.start(request, 'default', SINCE)).resolves.toEqual({ status: 'running' });

    expect(taskManager.schedule).toHaveBeenCalledWith(
      expect.objectContaining({
        id: SLOT_0,
        taskType: KNOWLEDGE_PURGE_TASK_TYPE,
        state: { status: 'running' },
        params: { since: SINCE, spaceId: 'default' },
      }),
      { request }
    );
    expect(taskManager.removeIfExists).not.toHaveBeenCalled();
  });

  it.each([
    ['an empty cutoff', '', 'default'],
    ['a cutoff over the bound', 'x'.repeat(MAX_PURGE_SINCE_LENGTH + 1), 'default'],
    ['an oversized space id', SINCE, 'x'.repeat(1000)],
  ])('refuses %s before it reads or schedules anything', async (_name, since, spaceId) => {
    const { taskManager, tasks } = setup({ [SLOT_0]: finished });

    await expect(
      tasks.start(httpServerMock.createKibanaRequest(), spaceId, since)
    ).rejects.toThrow();

    expect(taskManager.get).not.toHaveBeenCalled();
    expect(taskManager.schedule).not.toHaveBeenCalled();
    expect(taskManager.removeIfExists).not.toHaveBeenCalled();
  });

  it('accepts a cutoff of exactly the bound', async () => {
    const { taskManager, tasks } = setup();

    await tasks.start(
      httpServerMock.createKibanaRequest(),
      'default',
      'x'.repeat(MAX_PURGE_SINCE_LENGTH)
    );

    expect(taskManager.schedule).toHaveBeenCalled();
  });

  it('refuses a second purge while one is running', async () => {
    const { taskManager, tasks } = setup({ [SLOT_0]: running });

    await expect(
      tasks.start(httpServerMock.createKibanaRequest(), 'default', SINCE)
    ).rejects.toThrow('A knowledge purge is already running in this space.');
    expect(taskManager.schedule).not.toHaveBeenCalled();
  });

  it('schedules the next purge in the other slot, then removes the finished task by its id', async () => {
    const { taskManager, tasks } = setup({ [SLOT_0]: finished });

    await tasks.start(httpServerMock.createKibanaRequest(), 'default', SINCE);

    expect(taskManager.schedule).toHaveBeenCalledWith(
      expect.objectContaining({ id: SLOT_1 }),
      expect.anything()
    );
    expect(taskManager.removeIfExists).toHaveBeenCalledTimes(1);
    expect(taskManager.removeIfExists).toHaveBeenCalledWith(SLOT_0);
  });

  it('lets only one of two racing starts win, and never removes the winner task', async () => {
    const { taskManager, tasks } = setup({ [SLOT_0]: finished });
    taskManager.schedule
      .mockResolvedValueOnce({} as never)
      .mockRejectedValueOnce(SavedObjectsErrorHelpers.createConflictError('task', SLOT_1));
    const request = httpServerMock.createKibanaRequest();

    const results = await Promise.allSettled([
      tasks.start(request, 'default', SINCE),
      tasks.start(request, 'default', SINCE),
    ]);

    expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);
    expect(taskManager.schedule.mock.calls.map(([{ id }]) => id)).toEqual([SLOT_1, SLOT_1]);
    // Only the finished task is ever removed, never the id the winner just scheduled.
    expect(taskManager.removeIfExists.mock.calls.map(([id]) => id)).toEqual([SLOT_0]);
  });

  it('answers conflict, not success, to the caller that loses a concurrent start', async () => {
    const { taskManager, tasks } = setup();
    taskManager.schedule.mockRejectedValue(
      SavedObjectsErrorHelpers.createConflictError('task', 'id')
    );

    await expect(
      tasks.start(httpServerMock.createKibanaRequest(), 'default', SINCE)
    ).rejects.toThrow('A knowledge purge is already running in this space.');
  });

  it('does not hide a failing scheduler as a conflict', async () => {
    const { taskManager, tasks } = setup();
    taskManager.schedule.mockRejectedValue(new Error('es is down'));

    await expect(
      tasks.start(httpServerMock.createKibanaRequest(), 'default', SINCE)
    ).rejects.toThrow('es is down');
  });

  it('clears a leftover older task that would block the slot it needs', async () => {
    const { taskManager, tasks } = setup({
      [SLOT_0]: { ...finished, scheduledAt: '2026-01-01T00:00:00.000Z' },
      [SLOT_1]: { ...finished, scheduledAt: '2026-02-01T00:00:00.000Z' },
    });

    await tasks.start(httpServerMock.createKibanaRequest(), 'default', SINCE);

    // Slot 1 holds the newest, so the next purge goes to slot 0 once its leftover is cleared.
    expect(taskManager.removeIfExists.mock.calls.map(([id]) => id)).toEqual([SLOT_0, SLOT_1]);
    expect(taskManager.schedule).toHaveBeenCalledWith(
      expect.objectContaining({ id: SLOT_0 }),
      expect.anything()
    );
  });

  it('keeps a leftover that a concurrent start already replaced, so its running task survives', async () => {
    const { taskManager, tasks } = setup({
      [SLOT_0]: { ...finished, scheduledAt: '2026-01-01T00:00:00.000Z' },
      [SLOT_1]: { ...finished, scheduledAt: '2026-02-01T00:00:00.000Z' },
    });
    const read = taskManager.get.getMockImplementation();
    // The leftover in slot 0 is replaced by a racing starter between the read and the removal.
    let slot0Reads = 0;
    taskManager.get.mockImplementation(async (id: string) => {
      const task = (await read?.(id)) as { scheduledAt: Date };
      if (id === SLOT_0 && ++slot0Reads > 1) {
        return { ...task, scheduledAt: new Date('2026-02-01T00:10:00.000Z') } as never;
      }
      return task as never;
    });

    // The racing starter's task holds slot 0, so this start loses on the same id.
    taskManager.schedule.mockRejectedValue(
      SavedObjectsErrorHelpers.createConflictError('task', SLOT_0)
    );

    await expect(
      tasks.start(httpServerMock.createKibanaRequest(), 'default', SINCE)
    ).rejects.toThrow('A knowledge purge is already running in this space.');

    expect(taskManager.schedule).toHaveBeenCalledWith(
      expect.objectContaining({ id: SLOT_0 }),
      expect.anything()
    );
    expect(taskManager.removeIfExists).not.toHaveBeenCalled();
  });

  it('still reports running when removing the previous task fails after the schedule won', async () => {
    const { taskManager, tasks } = setup({ [SLOT_0]: finished });
    taskManager.removeIfExists.mockRejectedValue(new Error('es is down'));

    await expect(
      tasks.start(httpServerMock.createKibanaRequest(), 'default', SINCE)
    ).resolves.toEqual({ status: 'running' });
  });

  it('expires a purge that timed out and never reached its own retention delete', async () => {
    const { taskManager, tasks } = setup({
      [SLOT_0]: {
        status: TaskStatus.Failed,
        state: { status: 'running' },
        scheduledAt: '2026-01-31T00:00:00.000Z',
      },
    });

    await expect(tasks.getStatus('default')).resolves.toBeUndefined();
    expect(taskManager.removeIfExists).toHaveBeenCalledWith(SLOT_0);
  });

  it('reports the newest task of the space when both slots are held', async () => {
    const { tasks } = setup({
      [SLOT_0]: { ...finished, scheduledAt: '2026-01-01T00:00:00.000Z' },
      [SLOT_1]: { ...running, scheduledAt: '2026-02-01T00:00:00.000Z' },
    });

    await expect(tasks.getStatus('default')).resolves.toEqual({ status: 'running' });
  });

  it('allows a new purge after the previous task failed in the task manager', async () => {
    const { taskManager, tasks } = setup({
      [SLOT_0]: { status: TaskStatus.Failed, state: { status: 'running' } },
    });

    await tasks.start(httpServerMock.createKibanaRequest(), 'default', SINCE);

    expect(taskManager.schedule).toHaveBeenCalled();
  });

  it('does not read a failing task lookup as an idle space', async () => {
    const { taskManager, tasks } = setup();
    taskManager.get.mockRejectedValue(new Error('es is down'));

    await expect(
      tasks.start(httpServerMock.createKibanaRequest(), 'default', SINCE)
    ).rejects.toThrow('es is down');
    await expect(tasks.getStatus('default')).rejects.toThrow('es is down');
    expect(taskManager.schedule).not.toHaveBeenCalled();
  });

  it.each([
    ['running', running, 'running'],
    ['completed', finished, 'completed'],
    ['failed', { status: TaskStatus.Idle, state: { status: 'failed', error: 'boom' } }, 'failed'],
    [
      'lost by the task manager',
      { status: TaskStatus.Failed, state: { status: 'running' } },
      'failed',
    ],
    [
      'completed without its result',
      { status: TaskStatus.Idle, state: { status: 'completed' } },
      'failed',
    ],
    [
      'completed with a result of the wrong shape',
      { status: TaskStatus.Idle, state: { status: 'completed', result: { deleted: {} } } },
      'failed',
    ],
    ['stateless', { status: TaskStatus.Idle, state: {} }, 'failed'],
  ])('reports a %s purge', async (_name, held, expected) => {
    const { tasks } = setup({ [SLOT_0]: held });

    await expect(tasks.getStatus('default')).resolves.toMatchObject({ status: expected });
  });

  it('says a purge that stopped early may already have deleted knowledge', async () => {
    const { tasks } = setup({
      [SLOT_0]: { status: TaskStatus.Failed, state: { status: 'running' } },
    });

    await expect(tasks.getStatus('default')).resolves.toEqual({
      status: 'failed',
      error: expect.stringContaining('Some knowledge may already have been deleted'),
    });
  });

  it('reports nothing when the space never purged', async () => {
    const { tasks } = setup();

    await expect(tasks.getStatus('default')).resolves.toBeUndefined();
  });
});

describe('registerKnowledgePurgeTask', () => {
  const setup = () => {
    const taskManager = taskManagerMock.createSetup();
    const purge = jest.fn().mockResolvedValue(RESULT);
    const createClient = jest.fn().mockResolvedValue({ purge, preview: jest.fn() });
    registerKnowledgePurgeTask({
      taskManager,
      createClient,
      logger: loggingSystemMock.createLogger(),
    });
    const definition = taskManager.registerTaskDefinitions.mock.calls[0][0][
      KNOWLEDGE_PURGE_TASK_TYPE
    ] as {
      maxAttempts: number;
      stateSchemaByVersion: Record<
        number,
        { schema: { validate: (value: unknown) => unknown }; up: (state: never) => unknown }
      >;
      createTaskRunner: (context: never) => { run: () => Promise<Record<string, unknown>> };
    };
    const run = (context: { state: Record<string, unknown>; fakeRequest?: unknown }) =>
      definition
        .createTaskRunner({
          taskInstance: { state: context.state, params: { since: SINCE, spaceId: 'default' } },
          fakeRequest: context.fakeRequest,
          signal: new AbortController().signal,
        } as never)
        .run();
    return { definition, run, purge, createClient };
  };

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-02-01T00:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('accepts every state the task writes and rejects one it does not', () => {
    const { schema } = setup().definition.stateSchemaByVersion[1];
    const failures = [{ scope: 'wiki_pages', message: 'boom' }];

    expect(() => schema.validate({ status: 'running' })).not.toThrow();
    expect(() => schema.validate({ status: 'completed', result: RESULT })).not.toThrow();
    expect(() =>
      schema.validate({ status: 'completed', result: { ...RESULT, failures } })
    ).not.toThrow();
    expect(() => schema.validate({ status: 'failed', error: 'The purge failed.' })).not.toThrow();
    // The retention rerun clears the state before it deletes the task.
    expect(() => schema.validate({})).not.toThrow();
    expect(() => schema.validate({ status: 'done' })).toThrow();
    expect(() =>
      schema.validate({ status: 'completed', result: { since: SINCE, deleted: {}, failures: [] } })
    ).toThrow();
  });

  it('never retries, because a purge deletes irreversibly', () => {
    expect(setup().definition.maxAttempts).toBe(1);
  });

  it('purges as the scheduling user and keeps the result readable for the retention window', async () => {
    const { run, purge, createClient } = setup();
    const fakeRequest = httpServerMock.createKibanaRequest();

    const result = await run({ state: { status: 'running' }, fakeRequest });

    expect(createClient).toHaveBeenCalledWith(
      expect.objectContaining({ request: fakeRequest, spaceId: 'default' })
    );
    expect(purge).toHaveBeenCalledWith(SINCE);
    expect(result).toMatchObject({ state: { status: 'completed', result: RESULT } });
    expect(result.runAt).toEqual(new Date(Date.now() + RESULT_RETENTION_MS));
  });

  it('records a failure instead of throwing', async () => {
    const { run, createClient } = setup();
    createClient.mockRejectedValue(new Error('no es'));

    await expect(
      run({ state: { status: 'running' }, fakeRequest: httpServerMock.createKibanaRequest() })
    ).resolves.toMatchObject({ state: { status: 'failed', error: FAILED_MESSAGE } });
  });

  it('records a failure when something other than an Error is thrown', async () => {
    const { run, createClient } = setup();
    createClient.mockRejectedValue('nope');

    await expect(
      run({ state: { status: 'running' }, fakeRequest: httpServerMock.createKibanaRequest() })
    ).resolves.toMatchObject({ state: { status: 'failed', error: FAILED_MESSAGE } });
  });

  it('fails without credentials rather than purging', async () => {
    const { run, purge } = setup();

    await expect(run({ state: { status: 'running' } })).resolves.toMatchObject({
      state: { status: 'failed' },
    });
    expect(purge).not.toHaveBeenCalled();
  });

  it('deletes itself on the run after it finished', async () => {
    const { run, purge } = setup();

    await expect(run({ state: { status: 'completed', result: RESULT } })).resolves.toMatchObject({
      shouldDeleteTask: true,
    });
    expect(purge).not.toHaveBeenCalled();
  });

  it('does not purge from a state it did not write', async () => {
    const { run, purge } = setup();

    await expect(run({ state: {} })).resolves.toMatchObject({ shouldDeleteTask: true });
    expect(purge).not.toHaveBeenCalled();
  });
});

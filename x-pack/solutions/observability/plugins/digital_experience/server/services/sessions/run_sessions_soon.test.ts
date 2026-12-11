/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { SESSIONS_SYNC_DELAY_SECONDS, SESSIONS_TASK_ID } from '../../../common/sessions';
import { RUN_SOON_MIN_GAP_MS, runSessionsSoon } from './run_sessions_soon';
import { BROWSER_SESSIONS_PLATFORM } from './sessions_platforms';

const NOW = Date.parse('2026-12-10T10:10:00.000Z');
const SECOND = 1000;
const iso = (time: number) => new Date(time).toISOString();

/** A caught up task that ran a minute ago, and whose summaries stop at the sync delay before then. */
const task = (state: Record<string, unknown> = {}, overrides: Record<string, unknown> = {}) => ({
  id: SESSIONS_TASK_ID,
  enabled: true,
  state: {
    version: BROWSER_SESSIONS_PLATFORM.version,
    caughtUp: true,
    lastWriteAt: iso(NOW - 60 * SECOND),
    lastRunAt: iso(NOW - 60 * SECOND),
    checkpoint: iso(NOW - 60 * SECOND - SESSIONS_SYNC_DELAY_SECONDS * SECOND),
    ...state,
  },
  ...overrides,
});

describe('runSessionsSoon', () => {
  let taskManager: ReturnType<typeof taskManagerMock.createStart>;
  const logger = loggingSystemMock.createLogger();

  const run = () => runSessionsSoon({ taskManager, logger, now: NOW });

  beforeEach(() => {
    taskManager = taskManagerMock.createStart();
    taskManager.get.mockResolvedValue(task() as never);
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('runs the browser task now when its summaries are behind what a run could reach', async () => {
    expect(await run()).toBe(true);
    expect(taskManager.get).toHaveBeenCalledWith(BROWSER_SESSIONS_PLATFORM.taskId);
    expect(taskManager.runSoon).toHaveBeenCalledWith(SESSIONS_TASK_ID);
  });

  it('does nothing before sessions are set up', async () => {
    taskManager.get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError());

    expect(await run()).toBe(false);
    expect(taskManager.runSoon).not.toHaveBeenCalled();
  });

  it.each([
    ['turned off', task({}, { enabled: false })],
    ['still building the sessions, which runs again by itself', task({ caughtUp: false })],
    ['without a checkpoint', task({ checkpoint: null })],
    ['of another version, which the next run rebuilds', task({ version: 0 })],
  ])('does nothing for a task that is %s', async (_, instance) => {
    taskManager.get.mockResolvedValue(instance as never);

    expect(await run()).toBe(false);
    expect(taskManager.runSoon).not.toHaveBeenCalled();
  });

  it('does nothing when the task ran a moment ago, however often it is asked', async () => {
    taskManager.get.mockResolvedValue(
      task({ lastRunAt: iso(NOW - RUN_SOON_MIN_GAP_MS + SECOND) }) as never
    );

    expect(await run()).toBe(false);
    expect(taskManager.runSoon).not.toHaveBeenCalled();
  });

  it('does nothing when no event is old enough to summarize that the last run did not', async () => {
    const reach = NOW - SESSIONS_SYNC_DELAY_SECONDS * SECOND;
    taskManager.get.mockResolvedValue(
      task({ checkpoint: iso(reach - RUN_SOON_MIN_GAP_MS + SECOND) }) as never
    );

    expect(await run()).toBe(false);
    expect(taskManager.runSoon).not.toHaveBeenCalled();
  });

  it('runs a task that has written no session even when no event has aged past the delay', async () => {
    const reach = NOW - SESSIONS_SYNC_DELAY_SECONDS * SECOND;
    taskManager.get.mockResolvedValue(task({ lastWriteAt: null, checkpoint: iso(reach) }) as never);

    expect(await run()).toBe(true);
    expect(taskManager.runSoon).toHaveBeenCalledWith(SESSIONS_TASK_ID);
  });

  it('still waits for the gap between runs before the first session', async () => {
    taskManager.get.mockResolvedValue(
      task({ lastWriteAt: null, lastRunAt: iso(NOW - RUN_SOON_MIN_GAP_MS + SECOND) }) as never
    );

    expect(await run()).toBe(false);
  });

  it('runs a task that has no last run recorded', async () => {
    taskManager.get.mockResolvedValue(task({ lastRunAt: null }) as never);

    expect(await run()).toBe(true);
  });

  it('says it did not run when the task cannot, as when it is running already', async () => {
    taskManager.runSoon.mockRejectedValue(new Error('Task is already running'));

    expect(await run()).toBe(false);
    expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('Task is already running'));
  });

  it('fails when the task cannot be read, for the route to answer', async () => {
    taskManager.get.mockRejectedValue(new Error('Elasticsearch is down'));

    await expect(run()).rejects.toThrow('Elasticsearch is down');
  });
});

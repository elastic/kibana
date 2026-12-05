/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import {
  SESSIONS_LOOKBACK_DAYS,
  SESSIONS_TASK_ID,
  SESSIONS_VERSION,
} from '../../../common/sessions';
import { getSummariesReach } from './summaries_reach';

const CHECKPOINT = '2026-11-20T15:28:00.000Z';
const MINUTE = 60 * 1000;

describe('getSummariesReach', () => {
  let taskManager: ReturnType<typeof taskManagerMock.createStart>;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;

  const withTask = (state: Record<string, unknown>, interval = '1m') =>
    taskManager.get.mockResolvedValue(
      taskManagerMock.createTask({ id: SESSIONS_TASK_ID, state, schedule: { interval } })
    );

  beforeEach(() => {
    taskManager = taskManagerMock.createStart();
    logger = loggingSystemMock.createLogger();
  });

  it('is the checkpoint of the browser summaries task, with the lag threshold of its schedule', async () => {
    withTask({ version: SESSIONS_VERSION, checkpoint: CHECKPOINT });

    expect(await getSummariesReach(taskManager, logger)).toEqual({
      until: Date.parse(CHECKPOINT),
      lagThresholdMs: 5 * MINUTE,
      retainedDays: SESSIONS_LOOKBACK_DAYS,
    });
    expect(taskManager.get).toHaveBeenCalledWith(SESSIONS_TASK_ID);
  });

  it('allows a task that runs less often to lag further', async () => {
    withTask({ version: SESSIONS_VERSION, checkpoint: CHECKPOINT }, '5m');

    // Three missed runs plus the sync delay.
    expect(await getSummariesReach(taskManager, logger)).toEqual({
      until: Date.parse(CHECKPOINT),
      lagThresholdMs: 16 * MINUTE,
      retainedDays: SESSIONS_LOOKBACK_DAYS,
    });
  });

  // Retention shorter than the lookback leaves the rest of a range to the events.
  it('reaches only as far back as retention keeps the summaries', async () => {
    withTask({ version: SESSIONS_VERSION, checkpoint: CHECKPOINT, retentionDays: 7 });

    expect(await getSummariesReach(taskManager, logger)).toMatchObject({ retainedDays: 7 });
  });

  it('reaches the lookback when retention keeps them for longer, as the task builds no more', async () => {
    withTask({ version: SESSIONS_VERSION, checkpoint: CHECKPOINT, retentionDays: 365 });

    expect(await getSummariesReach(taskManager, logger)).toMatchObject({
      retainedDays: SESSIONS_LOOKBACK_DAYS,
    });
  });

  it('is null for summaries of another version, which the next run rebuilds', async () => {
    withTask({ version: SESSIONS_VERSION - 1, checkpoint: CHECKPOINT });

    expect(await getSummariesReach(taskManager, logger)).toBeNull();
  });

  it('is null before the first run has a checkpoint', async () => {
    withTask({ version: SESSIONS_VERSION, checkpoint: null });

    expect(await getSummariesReach(taskManager, logger)).toBeNull();
  });

  it('is null before the task is scheduled, or without Task Manager', async () => {
    taskManager.get.mockRejectedValue(
      SavedObjectsErrorHelpers.createGenericNotFoundError('task', SESSIONS_TASK_ID)
    );

    expect(await getSummariesReach(taskManager, logger)).toBeNull();
    expect(await getSummariesReach(undefined, logger)).toBeNull();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('is null, with a warning, when Task Manager fails', async () => {
    taskManager.get.mockRejectedValue(new Error('no shards available'));

    expect(await getSummariesReach(taskManager, logger)).toBeNull();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('no shards available'));
  });
});

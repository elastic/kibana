/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { SESSIONS_TASK_ID, SESSIONS_VERSION } from '../../../common/sessions';
import { getSummarizedUntil } from './summarized_until';

const CHECKPOINT = '2026-11-20T15:28:00.000Z';

describe('getSummarizedUntil', () => {
  let taskManager: ReturnType<typeof taskManagerMock.createStart>;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;

  const withState = (state: Record<string, unknown>) =>
    taskManager.get.mockResolvedValue(taskManagerMock.createTask({ id: SESSIONS_TASK_ID, state }));

  beforeEach(() => {
    taskManager = taskManagerMock.createStart();
    logger = loggingSystemMock.createLogger();
  });

  it('is the checkpoint of the browser summaries task', async () => {
    withState({ version: SESSIONS_VERSION, checkpoint: CHECKPOINT });

    expect(await getSummarizedUntil(taskManager, logger)).toBe(Date.parse(CHECKPOINT));
    expect(taskManager.get).toHaveBeenCalledWith(SESSIONS_TASK_ID);
  });

  it('is null for summaries of another version, which the next run rebuilds', async () => {
    withState({ version: SESSIONS_VERSION - 1, checkpoint: CHECKPOINT });

    expect(await getSummarizedUntil(taskManager, logger)).toBeNull();
  });

  it('is null before the first run has a checkpoint', async () => {
    withState({ version: SESSIONS_VERSION, checkpoint: null });

    expect(await getSummarizedUntil(taskManager, logger)).toBeNull();
  });

  it('is null before the task is scheduled, or without Task Manager', async () => {
    taskManager.get.mockRejectedValue(
      SavedObjectsErrorHelpers.createGenericNotFoundError('task', SESSIONS_TASK_ID)
    );

    expect(await getSummarizedUntil(taskManager, logger)).toBeNull();
    expect(await getSummarizedUntil(undefined, logger)).toBeNull();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('is null, with a warning, when Task Manager fails', async () => {
    taskManager.get.mockRejectedValue(new Error('no shards available'));

    expect(await getSummarizedUntil(taskManager, logger)).toBeNull();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('no shards available'));
  });
});

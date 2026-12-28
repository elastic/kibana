/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { removeRetiredPrivmonTasks } from './remove_retired_privmon_tasks';

const idsFrom = (start: number, count: number): string[] =>
  Array.from({ length: count }, (_, index) => `task-${start + index}`);

const findPage = (ids: string[]) => ({
  saved_objects: ids.map((id) => ({ id })),
  total: ids.length,
  per_page: 100,
  page: 1,
});

const succeeded = (ids: string[]) => ({
  statuses: ids.map((id) => ({ id, type: 'task', success: true })),
});

describe('removeRetiredPrivmonTasks', () => {
  const logger = loggingSystemMock.createLogger();
  const find = jest.fn();
  const bulkDelete = jest.fn();
  const taskRepo = { find, bulkDelete };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('deletes every page of leftover documents with one bulk request per page', async () => {
    const firstPage = idsFrom(0, 100);
    const secondPage = idsFrom(100, 40);
    find.mockResolvedValueOnce(findPage(firstPage)).mockResolvedValueOnce(findPage(secondPage));
    bulkDelete
      .mockResolvedValueOnce(succeeded(firstPage))
      .mockResolvedValueOnce(succeeded(secondPage));

    const removed = await removeRetiredPrivmonTasks({ taskRepo, logger });

    expect(removed).toBe(140);
    expect(bulkDelete).toHaveBeenCalledTimes(2);
    expect(find).toHaveBeenCalledTimes(2);
  });

  it('only asks for the retired task type and only deletes what it found', async () => {
    find.mockResolvedValueOnce(findPage(['task-a', 'task-b']));
    bulkDelete.mockResolvedValueOnce(succeeded(['task-a', 'task-b']));

    await removeRetiredPrivmonTasks({ taskRepo, logger });

    expect(find).toHaveBeenCalledWith({
      type: 'task',
      filter: 'task.attributes.taskType: "entity_analytics:monitoring:privileges:engine"',
      perPage: 100,
    });
    expect(bulkDelete).toHaveBeenCalledWith([
      { type: 'task', id: 'task-a' },
      { type: 'task', id: 'task-b' },
    ]);
  });

  it('does nothing and stays quiet when there are no leftover documents', async () => {
    find.mockResolvedValueOnce(findPage([]));

    const removed = await removeRetiredPrivmonTasks({ taskRepo, logger });

    expect(removed).toBe(0);
    expect(bulkDelete).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('ignores documents another node already deleted', async () => {
    find.mockResolvedValueOnce(findPage(['task-a', 'task-b']));
    bulkDelete.mockResolvedValueOnce({
      statuses: [
        {
          id: 'task-a',
          type: 'task',
          success: false,
          error: { statusCode: 404, error: 'Not Found', message: 'Not found' },
        },
        { id: 'task-b', type: 'task', success: true },
      ],
    });

    const removed = await removeRetiredPrivmonTasks({ taskRepo, logger });

    expect(removed).toBe(1);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('logs one warning for a page that fails and stops instead of reading it again', async () => {
    const page = idsFrom(0, 100);
    find.mockResolvedValue(findPage(page));
    bulkDelete.mockResolvedValue({
      statuses: page.map((id) => ({
        id,
        type: 'task',
        success: false,
        error: {
          statusCode: 503,
          error: 'Service Unavailable',
          message: 'Elasticsearch is unavailable',
        },
      })),
    });

    const removed = await removeRetiredPrivmonTasks({ taskRepo, logger });

    expect(removed).toBe(0);
    expect(find).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Failed to delete 100 leftover privilege monitoring task document(s)')
    );
  });
});

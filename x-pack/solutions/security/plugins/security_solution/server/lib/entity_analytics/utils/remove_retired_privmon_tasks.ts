/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ISavedObjectsRepository, Logger } from '@kbn/core/server';

const RETIRED_PRIVMON_TASK_TYPE = 'entity_analytics:monitoring:privileges:engine';
const PAGE_SIZE = 100;
const NOT_FOUND_STATUS_CODE = 404;

type TaskRepository = Pick<ISavedObjectsRepository, 'find' | 'bulkDelete'>;

/**
 * Deletes leftover Task Manager documents of the retired privilege monitoring task, one page at a
 * time with a single bulk request per page, and returns how many it deleted. The legacy engine
 * scheduled one task per space.
 */
export const removeRetiredPrivmonTasks = async ({
  taskRepo,
  logger,
}: {
  taskRepo: TaskRepository;
  logger: Logger;
}): Promise<number> => {
  let removed = 0;
  let hasMore = true;

  // Delete as we go, so each pass sees the next batch of remaining documents.
  while (hasMore) {
    const { saved_objects: tasks } = await taskRepo.find({
      type: 'task',
      filter: `task.attributes.taskType: "${RETIRED_PRIVMON_TASK_TYPE}"`,
      perPage: PAGE_SIZE,
    });

    if (tasks.length === 0) {
      break;
    }

    const { statuses } = await taskRepo.bulkDelete(tasks.map(({ id }) => ({ type: 'task', id })));

    const deleted = statuses.filter(({ success }) => success).length;
    // Another node may have deleted a document first.
    const gone = statuses.filter(
      ({ success, error }) => !success && error?.statusCode === NOT_FOUND_STATUS_CODE
    ).length;
    const failures = statuses.flatMap(({ success, error }) =>
      !success && error?.statusCode !== NOT_FOUND_STATUS_CODE
        ? [error?.message ?? 'unknown error']
        : []
    );

    if (failures.length > 0) {
      logger.warn(
        `Failed to delete ${failures.length} leftover privilege monitoring task document(s): ${failures[0]}`
      );
    }

    removed += deleted;
    // A short page is the last one. A page where nothing could be deleted would be read again
    // unchanged, so stop instead of looping.
    hasMore = tasks.length === PAGE_SIZE && deleted + gone > 0;
  }

  return removed;
};

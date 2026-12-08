/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { errors } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core/server';
import { REQUESTS_PER_SECOND } from './constants';

const TASKS_INDEX = '.tasks';

const isNotFoundError = (error: unknown): boolean =>
  error instanceof errors.ResponseError && error.statusCode === 404;

export const startDeleteByQuery = async ({
  esClient,
  index,
  query,
  signal,
}: {
  esClient: ElasticsearchClient;
  index: string;
  query: estypes.QueryDslQueryContainer;
  signal: AbortSignal;
}): Promise<string> => {
  const { task } = await esClient.deleteByQuery(
    {
      index,
      query,
      ignore_unavailable: true,
      conflicts: 'proceed',
      refresh: true,
      requests_per_second: REQUESTS_PER_SECOND,
      wait_for_completion: false,
    },
    { signal }
  );

  if (task === undefined) {
    throw new Error(`Delete by query on ${index} did not return a task id`);
  }
  return String(task);
};

export type DeleteByQueryTaskStatus = { completed: false } | { completed: true; deleted: number };

export const getDeleteByQueryTaskStatus = async ({
  esClient,
  taskId,
  signal,
}: {
  esClient: ElasticsearchClient;
  taskId: string;
  signal: AbortSignal;
}): Promise<DeleteByQueryTaskStatus> => {
  let result: estypes.TasksGetResponse;
  try {
    result = await esClient.tasks.get({ task_id: taskId, wait_for_completion: false }, { signal });
  } catch (error) {
    if (isNotFoundError(error)) {
      throw new Error(`Delete by query task ${taskId} no longer exists`);
    }
    throw error;
  }

  if (!result.completed) {
    return { completed: false };
  }

  if (result.error) {
    throw new Error(
      `Delete by query task ${taskId} failed: ${result.error.reason ?? result.error.type}`
    );
  }

  const response: estypes.DeleteByQueryResponse | undefined = result.response;
  const [failure] = response?.failures ?? [];
  if (failure) {
    throw new Error(
      `Delete by query task ${taskId} failed: ${failure.cause.reason ?? failure.cause.type}`
    );
  }
  if (response?.timed_out) {
    throw new Error(`Delete by query task ${taskId} timed out`);
  }

  return { completed: true, deleted: response?.deleted ?? 0 };
};

export const cancelDeleteByQueryTask = async ({
  esClient,
  taskId,
}: {
  esClient: ElasticsearchClient;
  taskId: string;
}): Promise<void> => {
  try {
    await esClient.tasks.cancel({ task_id: taskId });
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw error;
    }
  }
};

/** Removes the completed task result Elasticsearch stores in `.tasks`. */
export const deleteDeleteByQueryTaskResult = async ({
  esClient,
  taskId,
}: {
  esClient: ElasticsearchClient;
  taskId: string;
}): Promise<void> => {
  try {
    await esClient.delete({ index: TASKS_INDEX, id: taskId });
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw error;
    }
  }
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DiagnosticResult } from '@elastic/elasticsearch';
import { errors } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import {
  cancelDeleteByQueryTask,
  deleteDeleteByQueryTaskResult,
  getDeleteByQueryTaskStatus,
  startDeleteByQuery,
} from './delete_by_query_task';

const TASK_ID = 'node:1';

const responseError = (statusCode: number) =>
  new errors.ResponseError({ statusCode } as DiagnosticResult);

describe('delete by query task helpers', () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const { signal } = new AbortController();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('startDeleteByQuery', () => {
    const query = { term: { space_id: 'space-a' } };

    it('starts a throttled delete by query in the background and returns its task id', async () => {
      esClient.deleteByQuery.mockResolvedValueOnce({ task: TASK_ID });

      await expect(
        startDeleteByQuery({ esClient, index: '.rule-events', query, signal })
      ).resolves.toBe(TASK_ID);
      expect(esClient.deleteByQuery).toHaveBeenCalledWith(
        {
          index: '.rule-events',
          query,
          ignore_unavailable: true,
          conflicts: 'proceed',
          refresh: true,
          requests_per_second: 1_000,
          wait_for_completion: false,
        },
        { signal }
      );
    });

    it('throws when Elasticsearch returns no task id', async () => {
      esClient.deleteByQuery.mockResolvedValueOnce({});

      await expect(
        startDeleteByQuery({ esClient, index: '.rule-events', query, signal })
      ).rejects.toThrow('Delete by query on .rule-events did not return a task id');
    });
  });

  describe('getDeleteByQueryTaskStatus', () => {
    const getStatus = () => getDeleteByQueryTaskStatus({ esClient, taskId: TASK_ID, signal });

    it('reports a running task as not completed', async () => {
      esClient.tasks.get.mockResolvedValueOnce({ completed: false, task: {} } as never);

      await expect(getStatus()).resolves.toEqual({ completed: false });
      expect(esClient.tasks.get).toHaveBeenCalledWith(
        { task_id: TASK_ID, wait_for_completion: false },
        { signal }
      );
    });

    it('returns the number of deleted docs once completed', async () => {
      esClient.tasks.get.mockResolvedValueOnce({
        completed: true,
        task: {},
        response: { deleted: 42, failures: [] },
      } as never);

      await expect(getStatus()).resolves.toEqual({ completed: true, deleted: 42 });
    });

    it('throws when the task failed', async () => {
      esClient.tasks.get.mockResolvedValueOnce({
        completed: true,
        task: {},
        error: { type: 'index_not_found_exception', reason: 'no such index' },
      } as never);

      await expect(getStatus()).rejects.toThrow(
        'Delete by query task node:1 failed: no such index'
      );
    });

    it('throws when the delete by query reports failures', async () => {
      esClient.tasks.get.mockResolvedValueOnce({
        completed: true,
        task: {},
        response: {
          deleted: 3,
          failures: [{ cause: { type: 'es_rejected_execution_exception', reason: 'rejected' } }],
        },
      } as never);

      await expect(getStatus()).rejects.toThrow('Delete by query task node:1 failed: rejected');
    });

    it('throws when the delete by query timed out', async () => {
      esClient.tasks.get.mockResolvedValueOnce({
        completed: true,
        task: {},
        response: { deleted: 3, failures: [], timed_out: true },
      } as never);

      await expect(getStatus()).rejects.toThrow('Delete by query task node:1 timed out');
    });

    it('throws when the task no longer exists', async () => {
      esClient.tasks.get.mockRejectedValueOnce(responseError(404));

      await expect(getStatus()).rejects.toThrow('Delete by query task node:1 no longer exists');
    });

    it('rethrows other errors', async () => {
      const error = responseError(503);
      esClient.tasks.get.mockRejectedValueOnce(error);

      await expect(getStatus()).rejects.toBe(error);
    });
  });

  describe.each([
    ['cancelDeleteByQueryTask', cancelDeleteByQueryTask, () => esClient.tasks.cancel],
    ['deleteDeleteByQueryTaskResult', deleteDeleteByQueryTaskResult, () => esClient.delete],
  ] as const)('%s', (_, helper, getEsMethod) => {
    it('ignores a task that no longer exists', async () => {
      getEsMethod().mockRejectedValueOnce(responseError(404));

      await expect(helper({ esClient, taskId: TASK_ID })).resolves.toBeUndefined();
    });

    it('rethrows other errors', async () => {
      const error = responseError(503);
      getEsMethod().mockRejectedValueOnce(error);

      await expect(helper({ esClient, taskId: TASK_ID })).rejects.toBe(error);
    });
  });

  it('cancels the task by id', async () => {
    esClient.tasks.cancel.mockResolvedValueOnce({} as never);

    await cancelDeleteByQueryTask({ esClient, taskId: TASK_ID });

    expect(esClient.tasks.cancel).toHaveBeenCalledWith({ task_id: TASK_ID });
  });

  it('deletes the stored task result from .tasks', async () => {
    esClient.delete.mockResolvedValueOnce({} as never);

    await deleteDeleteByQueryTaskResult({ esClient, taskId: TASK_ID });

    expect(esClient.delete).toHaveBeenCalledWith({ index: '.tasks', id: TASK_ID });
  });
});

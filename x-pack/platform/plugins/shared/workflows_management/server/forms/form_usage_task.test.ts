/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { savedObjectsRepositoryMock } from '@kbn/core-saved-objects-api-server-mocks';
import type { RunContext } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import {
  computeFormsUsage,
  EMPTY_FORMS_USAGE_TASK_STATE,
  FORMS_USAGE_TASK_ID,
  FORMS_USAGE_TASK_TYPE,
  registerFormsUsageTask,
  scheduleFormsUsageTask,
} from './form_usage_task';

const SECRET_LINK = { level: 'secret_link' as const };

const setup = ({
  runsPerWorkflow = {} as Record<string, number>,
  triggers = [] as unknown[],
  forms = [] as Array<{ workflowId: string; access: typeof SECRET_LINK | null; enabled: boolean }>,
  failedShards = 0,
} = {}) => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  esClient.search.mockImplementation(async (request) => {
    const isExecutions = Array.isArray(request?.index);
    return {
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, failed: failedShards },
      hits: {
        hits: isExecutions
          ? []
          : triggers.map((trigger, index) => ({
              _index: 'workflows',
              _id: String(index),
              _source: { definition: { triggers: [{ type: 'schedule' }, trigger] } },
            })),
      },
      aggregations: isExecutions
        ? {
            per_form: {
              buckets: Object.entries(runsPerWorkflow).map(([workflowId, count]) => ({
                key: { workflowId },
                doc_count: count,
              })),
            },
          }
        : undefined,
    };
  });
  const repository = savedObjectsRepositoryMock.create();
  repository.createPointInTimeFinder.mockReturnValue({
    async *find() {
      yield { saved_objects: forms.map((attributes) => ({ attributes })) };
    },
    close: jest.fn(),
  } as unknown as ReturnType<typeof repository.createPointInTimeFinder>);
  return { esClient, repository };
};

describe('computeFormsUsage', () => {
  it('reports the distribution of form runs per workflow, without ids', async () => {
    const runsPerWorkflow = { a: 1, b: 5, c: 50, d: 500, e: 5000 };
    const { esClient, repository } = setup({
      runsPerWorkflow,
      forms: [
        { workflowId: 'a', access: SECRET_LINK, enabled: true },
        { workflowId: 'quiet', access: SECRET_LINK, enabled: true },
        { workflowId: 'offline', access: null, enabled: true },
      ],
    });

    const usage = await computeFormsUsage({ esClient, repository, canEncrypt: true });

    expect(usage.submissions_30d).toEqual({
      forms_with_any: 5,
      total: 5556,
      min: 1,
      avg: 5556 / 5,
      p50: 50,
      p90: 5000,
      max: 5000,
      forms_by_range: { '1_10': 2, '11_100': 1, '101_1000': 1, over_1000: 1 },
    });
    expect(usage.online_without_submissions_30d).toBe(1);
    expect(JSON.stringify(usage)).not.toMatch(/"(a|b|quiet)"/);
    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: {
          bool: {
            filter: [
              { term: { triggeredBy: 'form' } },
              { range: { createdAt: { gte: 'now-30d' } } },
            ],
          },
        },
      })
    );
  });

  it('reports field counts, types and widgets of the form triggers', async () => {
    const { esClient, repository } = setup({
      triggers: [
        {
          type: 'form',
          title: 'A',
          inputs: {
            properties: {
              name: { type: 'string' },
              notes: { type: 'string' },
              age: { type: 'integer' },
              tag: { $ref: '#/definitions/tag' },
            },
          },
          ui: { notes: { 'ui:widget': 'textarea' } },
        },
        { type: 'form', title: 'B' },
      ],
    });

    const { fields } = await computeFormsUsage({ esClient, repository, canEncrypt: true });

    expect(fields).toEqual({
      max: 4,
      avg: 2,
      by_type: { string: 2, integer: 1, other: 1 },
      by_widget: { default: 3, textarea: 1 },
    });
  });

  it('pages through every workflow with form runs', async () => {
    const { esClient, repository } = setup();
    const page = (from: number, size: number) => ({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, failed: 0 },
      hits: { hits: [] },
      aggregations: {
        per_form: {
          after_key: { workflowId: `w${from + size - 1}` },
          buckets: Array.from({ length: size }, (_, index) => ({
            key: { workflowId: `w${from + index}` },
            doc_count: 1,
          })),
        },
      },
    });
    esClient.search.mockImplementation(async (request) => {
      if (!Array.isArray(request?.index)) return page(0, 0);
      const isFirst = !JSON.stringify(request.aggs).includes('after');
      return isFirst ? page(0, 1000) : page(1000, 1);
    });

    const usage = await computeFormsUsage({ esClient, repository, canEncrypt: true });

    expect(usage.submissions_30d.forms_with_any).toBe(1001);
    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        aggs: {
          per_form: {
            composite: expect.objectContaining({ after: { workflowId: 'w999' } }),
          },
        },
      })
    );
  });

  it('fails on a partial search result', async () => {
    const { esClient, repository } = setup({ failedShards: 1 });

    await expect(computeFormsUsage({ esClient, repository, canEncrypt: true })).rejects.toThrow(
      'Partial search result'
    );
  });

  it('reports zeros without forms', async () => {
    const { esClient, repository } = setup();

    const usage = await computeFormsUsage({ esClient, repository, canEncrypt: true });

    expect(usage.submissions_30d.max).toBe(0);
    expect(usage.fields).toEqual({ max: 0, avg: 0, by_type: {}, by_widget: {} });
  });
});

describe('registerFormsUsageTask', () => {
  const runTask = async (search: () => Promise<never>) => {
    const taskManager = taskManagerMock.createSetup();
    const coreStart = coreMock.createStart();
    jest.mocked(coreStart.elasticsearch.client.asInternalUser.search).mockImplementation(search);
    registerFormsUsageTask({
      taskManager,
      getStartServices: jest.fn().mockResolvedValue([coreStart, {}, {}]),
      canEncrypt: true,
      logger: loggingSystemMock.createLogger(),
    });
    const [[definitions]] = taskManager.registerTaskDefinitions.mock.calls;
    const previous = { ...EMPTY_FORMS_USAGE_TASK_STATE, online_without_submissions_30d: 7 };
    const runner = definitions[FORMS_USAGE_TASK_TYPE].createTaskRunner({
      taskInstance: taskManagerMock.createTask({ state: previous }),
    } as RunContext);
    return { result: await runner.run(), previous };
  };

  it('keeps the last stats when a run fails', async () => {
    const { result, previous } = await runTask(async () => {
      throw new Error('boom');
    });

    expect(result).toEqual({ state: previous });
  });
});

describe('scheduleFormsUsageTask', () => {
  it('schedules the task once a day', async () => {
    const taskManager = taskManagerMock.createStart();

    await scheduleFormsUsageTask(taskManager, loggingSystemMock.createLogger());

    expect(taskManager.ensureScheduled).toHaveBeenCalledWith(
      expect.objectContaining({
        id: FORMS_USAGE_TASK_ID,
        taskType: FORMS_USAGE_TASK_TYPE,
        schedule: { interval: '1d' },
      })
    );
  });
});

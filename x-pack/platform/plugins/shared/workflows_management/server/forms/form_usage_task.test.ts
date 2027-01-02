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
import type { CheckFormUsage } from './form_usage_task';
import {
  computeFormsUsage,
  EMPTY_FORMS_USAGE_TASK_STATE,
  FORMS_USAGE_TASK_ID,
  FORMS_USAGE_TASK_TYPE,
  registerFormsUsageTask,
  scheduleFormsUsageTask,
} from './form_usage_task';
import { FormAccountCheckError } from '../lib/get_form_usage_reasons';

const SECRET_LINK = { level: 'secret_link' as const };

const setup = ({
  runsPerWorkflow = {} as Record<string, number>,
  triggers = [] as unknown[],
  forms = [] as Array<{ workflowId: string; access: typeof SECRET_LINK | null; space?: string }>,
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
      yield {
        saved_objects: forms.map(({ space, ...attributes }) => ({
          attributes: {
            ...attributes,
            formId: 'default',
            enabled: true,
            workflowCreatedAt: 'then',
          },
          namespaces: space ? [space] : undefined,
        })),
      };
    },
    close: jest.fn(),
  } as unknown as ReturnType<typeof repository.createPointInTimeFinder>);
  return { esClient, repository };
};

const allOnline: CheckFormUsage = async () => [];
const logger = loggingSystemMock.createLogger();
const NO_FIELDS = EMPTY_FORMS_USAGE_TASK_STATE.fields;

describe('computeFormsUsage', () => {
  it('reports the distribution of form runs per workflow, without ids', async () => {
    const runsPerWorkflow = { a: 1, b: 5, c: 50, d: 500, e: 5000 };
    const { esClient, repository } = setup({
      runsPerWorkflow,
      forms: [
        { workflowId: 'a', access: SECRET_LINK },
        { workflowId: 'quiet', access: SECRET_LINK },
        { workflowId: 'quiet-offline', access: SECRET_LINK },
        { workflowId: 'not-published', access: null },
      ],
    });

    const usage = await computeFormsUsage({
      esClient,
      repository,
      logger,
      checkForm: async ({ workflowId }) =>
        workflowId === 'quiet-offline' ? ['workflow_disabled'] : [],
    });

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
            must_not: [{ term: { deleted: true } }],
          },
        },
      }),
      { signal: undefined }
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
              odd: { type: 'toString' },
            },
          },
          ui: { notes: { 'ui:widget': 'textarea' }, odd: { 'ui:widget': 'custom' } },
        },
        { type: 'form', title: 'B' },
      ],
    });

    const { fields } = await computeFormsUsage({
      esClient,
      repository,
      logger,
      checkForm: allOnline,
    });

    expect(fields).toEqual({
      max: 5,
      avg: 2.5,
      by_type: { ...NO_FIELDS.by_type, string: 2, integer: 1, other: 2 },
      by_widget: { ...NO_FIELDS.by_widget, default: 3, textarea: 1, other: 1 },
    });
  });

  it('counts the fields of conditional branches', async () => {
    const { esClient, repository } = setup({
      triggers: [
        {
          type: 'form',
          title: 'A',
          inputs: {
            properties: { kind: { type: 'string' } },
            if: { properties: { kind: { const: 'other' } } },
            then: { properties: { details: { type: 'string' } } },
            else: { properties: { count: { type: 'integer' } } },
          },
          ui: { details: { 'ui:widget': 'textarea' } },
        },
      ],
    });

    const { fields } = await computeFormsUsage({
      esClient,
      repository,
      logger,
      checkForm: allOnline,
    });

    expect(fields).toEqual({
      max: 3,
      avg: 3,
      by_type: { ...NO_FIELDS.by_type, string: 2, integer: 1 },
      by_widget: { ...NO_FIELDS.by_widget, default: 2, textarea: 1 },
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

    const usage = await computeFormsUsage({ esClient, repository, logger, checkForm: allOnline });

    expect(usage.submissions_30d.forms_with_any).toBe(1001);
    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        aggs: {
          per_form: {
            composite: expect.objectContaining({ after: { workflowId: 'w999' } }),
          },
        },
      }),
      { signal: undefined }
    );
  });

  it('fails on a partial search result', async () => {
    const { esClient, repository } = setup({ failedShards: 1 });

    await expect(
      computeFormsUsage({ esClient, repository, logger, checkForm: allOnline })
    ).rejects.toThrow('Partial search result');
  });

  it('reports zeros without forms', async () => {
    const { esClient, repository } = setup();

    const usage = await computeFormsUsage({ esClient, repository, logger, checkForm: allOnline });

    expect(usage.submissions_30d.max).toBe(0);
    expect(usage.fields).toEqual(NO_FIELDS);
  });
});

describe('computeFormsUsage form status', () => {
  beforeEach(() => {
    logger.warn.mockClear();
  });

  const NO_REASONS = EMPTY_FORMS_USAGE_TASK_STATE.forms_offline_by_reason;
  const published = (workflowId: string, space?: string) => ({
    workflowId,
    access: SECRET_LINK,
    space,
  });

  it('counts online, offline and not published forms, with one count per offline reason', async () => {
    const { esClient, repository } = setup({
      forms: [
        published('online-1'),
        published('online-2', 'team-a'),
        published('disabled'),
        published('no-account'),
        published('two-reasons'),
        published('repeated-reason'),
        { workflowId: 'not-published', access: null },
      ],
    });
    const checkForm = jest.fn<ReturnType<CheckFormUsage>, Parameters<CheckFormUsage>>(
      async ({ workflowId }) => {
        switch (workflowId) {
          case 'disabled':
            return ['workflow_disabled'];
          case 'no-account':
            return ['no_service_account'];
          case 'two-reasons':
            return ['workflow_disabled', 'not_bound'];
          case 'repeated-reason':
            return ['stale_form', 'stale_form'];
          default:
            return [];
        }
      }
    );

    const usage = await computeFormsUsage({ esClient, repository, logger, checkForm });

    expect(usage).toEqual(
      expect.objectContaining({
        forms_total: 7,
        forms_checked: 7,
        truncated: false,
        forms_online: 2,
        forms_offline: 4,
        forms_not_published: 1,
        forms_offline_by_reason: {
          ...NO_REASONS,
          workflow_disabled: 2,
          no_service_account: 1,
          not_bound: 1,
          stale_form: 1,
        },
      })
    );
    // The check gets the space of the form. A form without an access level needs no check.
    expect(checkForm).toHaveBeenCalledTimes(6);
    expect(checkForm).toHaveBeenCalledWith(
      expect.objectContaining({ workflowId: 'online-1' }),
      'default'
    );
    expect(checkForm).toHaveBeenCalledWith(
      expect.objectContaining({ workflowId: 'online-2' }),
      'team-a'
    );
    expect(checkForm).not.toHaveBeenCalledWith(
      expect.objectContaining({ workflowId: 'not-published' }),
      expect.anything()
    );
  });

  it('counts a check that throws under unknown and the reasons it kept, and logs one warning', async () => {
    const { esClient, repository } = setup({
      forms: ['broken', 'broken-account', 'fine-1', 'fine-2'].map((id) => published(id)),
    });

    const usage = await computeFormsUsage({
      esClient,
      repository,
      logger,
      checkForm: async ({ workflowId }) => {
        if (workflowId === 'broken') throw new Error('boom');
        if (workflowId === 'broken-account') {
          throw new FormAccountCheckError(['workflow_disabled'], new Error('no binding'));
        }
        return [];
      },
    });

    expect(usage).toEqual(
      expect.objectContaining({
        forms_checked: 4,
        forms_online: 2,
        forms_offline: 2,
        forms_offline_by_reason: { ...NO_REASONS, workflow_disabled: 1, unknown: 2 },
      })
    );
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      '2 of 4 form status checks failed. First error: Error: boom'
    );
  });

  it('fails the run when more than half of the checks throw', async () => {
    const { esClient, repository } = setup({
      forms: ['broken-1', 'broken-2', 'fine'].map((id) => published(id)),
    });

    await expect(
      computeFormsUsage({
        esClient,
        repository,
        logger,
        checkForm: async ({ workflowId }) => {
          if (workflowId !== 'fine') throw new Error(`boom ${workflowId}`);
          return [];
        },
      })
    ).rejects.toThrow('2 of 3 form status checks failed. First error: Error: boom broken-1');
  });

  it('starts no check after the run is cancelled', async () => {
    const { esClient, repository } = setup({ forms: [published('a'), published('b')] });
    const checkForm = jest.fn(allOnline);

    await expect(
      computeFormsUsage({ esClient, repository, logger, checkForm, signal: AbortSignal.abort() })
    ).rejects.toThrow();

    expect(checkForm).not.toHaveBeenCalled();
  });

  it('stops at the time budget and reports the forms it did not check', async () => {
    const { esClient, repository } = setup({
      forms: [
        ...Array.from({ length: 25 }, (_, index) => published(`w${index}`)),
        { workflowId: 'not-published', access: null },
      ],
    });
    let now = 1_000;
    const dateNow = jest.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      // Each check moves the clock by 100 ms, so the budget of 500 ms ends after 5 checks.
      const checkForm = jest.fn<ReturnType<CheckFormUsage>, Parameters<CheckFormUsage>>(
        async () => {
          now += 100;
          return [];
        }
      );

      const usage = await computeFormsUsage({
        esClient,
        repository,
        logger,
        checkForm,
        budgetMs: 500,
      });

      expect(checkForm).toHaveBeenCalledTimes(5);
      expect(usage).toEqual(
        expect.objectContaining({
          forms_total: 26,
          forms_checked: 6,
          truncated: true,
          forms_online: 5,
          forms_offline: 0,
          forms_not_published: 1,
          online_without_submissions_30d: 5,
        })
      );
    } finally {
      dateNow.mockRestore();
    }
  });
});

describe('registerFormsUsageTask', () => {
  interface TaskRunOptions {
    checkForm: CheckFormUsage;
    repository: ReturnType<typeof setup>['repository'];
  }

  const runTask = async (
    search: () => Promise<never>,
    signal = new AbortController().signal,
    { checkForm = allOnline, repository }: Partial<TaskRunOptions> = {}
  ) => {
    const taskManager = taskManagerMock.createSetup();
    const coreStart = coreMock.createStart();
    jest.mocked(coreStart.elasticsearch.client.asInternalUser.search).mockImplementation(search);
    if (repository) coreStart.savedObjects.createInternalRepository.mockReturnValue(repository);
    const taskLogger = loggingSystemMock.createLogger();
    registerFormsUsageTask({
      taskManager,
      getStartServices: jest.fn().mockResolvedValue([coreStart, {}, {}]),
      createCheckForm: async () => checkForm,
      logger: taskLogger,
    });
    const [[definitions]] = taskManager.registerTaskDefinitions.mock.calls;
    const previous = { ...EMPTY_FORMS_USAGE_TASK_STATE, online_without_submissions_30d: 7 };
    const runner = definitions[FORMS_USAGE_TASK_TYPE].createTaskRunner({
      taskInstance: taskManagerMock.createTask({ state: previous }),
      signal,
    } as RunContext);
    return {
      result: await runner.run(),
      previous,
      taskLogger,
      search: coreStart.elasticsearch.client.asInternalUser.search,
    };
  };

  it('keeps the last stats when a run fails', async () => {
    const { result, previous } = await runTask(async () => {
      throw new Error('boom');
    });

    expect(result).toEqual({ state: previous });
  });

  it('keeps the last stats when most status checks throw, and logs the failure once', async () => {
    const { esClient, repository } = setup({
      forms: [
        { workflowId: 'a', access: SECRET_LINK },
        { workflowId: 'b', access: SECRET_LINK },
      ],
    });

    const { result, previous, taskLogger } = await runTask(
      esClient.search as unknown as () => Promise<never>,
      undefined,
      {
        repository,
        checkForm: async () => {
          throw new Error('backend down');
        },
      }
    );

    expect(result).toEqual({ state: previous });
    expect(taskLogger.warn).toHaveBeenCalledTimes(1);
    expect(taskLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('2 of 2 form status checks failed. First error: Error: backend down')
    );
  });

  it('passes the abort signal of the run to the searches', async () => {
    const { signal } = new AbortController();

    const { search } = await runTask(async () => {
      throw new Error('boom');
    }, signal);

    expect(search).toHaveBeenCalledWith(expect.anything(), { signal });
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

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type {
  ElasticsearchClient,
  ISavedObjectsRepository,
  Logger,
  StartServicesAccessor,
} from '@kbn/core/server';
import type {
  RunContext,
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import { FORM_TRIGGER_SOURCE, isFormTrigger } from '@kbn/workflows';
import type { WorkflowYaml } from '@kbn/workflows';
import { WORKFLOW_FORM_SAVED_OBJECT_TYPE } from './form_saved_object';
import type { WorkflowFormAttributes } from './form_saved_object';
import { isFormOnline } from './utils';
import { WORKFLOWS_EXECUTIONS_DATA_STREAM, WORKFLOWS_EXECUTIONS_INDEX } from '../../common';
import { workflowIndexName } from '../storage/workflow_storage';

export const FORMS_USAGE_TASK_TYPE = 'workflows_forms_usage';
export const FORMS_USAGE_TASK_ID = `Workflows-${FORMS_USAGE_TASK_TYPE}`;

const SUBMISSION_WINDOW = 'now-30d';
const PER_PAGE = 1000;
// Bounds the task reads. Field stats cover at most this many form triggers.
const MAX_FORM_TRIGGERS = 10_000;
// Bounds the pages of form runs: 100k workflows with a form run in 30 days.
const MAX_SUBMISSION_PAGES = 100;
const JSON_SCHEMA_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'array', 'object']);

const countsSchema = schema.recordOf(schema.string({ maxLength: 64 }), schema.number());

const stateSchemaV1 = schema.object({
  submissions_30d: schema.object({
    forms_with_any: schema.number(),
    total: schema.number(),
    min: schema.number(),
    avg: schema.number(),
    p50: schema.number(),
    p90: schema.number(),
    max: schema.number(),
    forms_by_range: schema.object({
      '1_10': schema.number(),
      '11_100': schema.number(),
      '101_1000': schema.number(),
      over_1000: schema.number(),
    }),
  }),
  online_without_submissions_30d: schema.number(),
  fields: schema.object({
    max: schema.number(),
    avg: schema.number(),
    by_type: countsSchema,
    by_widget: countsSchema,
  }),
});

/**
 * Per-form stats without ids or names. The `workflows_forms` collector reports them. A plain
 * interface, because the telemetry schema check cannot read a `TypeOf` type.
 */
export interface FormsUsageTaskState {
  submissions_30d: {
    forms_with_any: number;
    total: number;
    min: number;
    avg: number;
    p50: number;
    p90: number;
    max: number;
    forms_by_range: { '1_10': number; '11_100': number; '101_1000': number; over_1000: number };
  };
  online_without_submissions_30d: number;
  fields: {
    max: number;
    avg: number;
    by_type: Record<string, number>;
    by_widget: Record<string, number>;
  };
}

export const EMPTY_FORMS_USAGE_TASK_STATE: FormsUsageTaskState = {
  submissions_30d: {
    forms_with_any: 0,
    total: 0,
    min: 0,
    avg: 0,
    p50: 0,
    p90: 0,
    max: 0,
    forms_by_range: { '1_10': 0, '11_100': 0, '101_1000': 0, over_1000: 0 },
  },
  online_without_submissions_30d: 0,
  fields: { max: 0, avg: 0, by_type: {}, by_widget: {} },
};

const stateSchemaByVersion = {
  1: {
    up: (state: Record<string, unknown>) => ({ ...EMPTY_FORMS_USAGE_TASK_STATE, ...state }),
    schema: stateSchemaV1,
  },
};

export type FormUsageAttributes = Pick<WorkflowFormAttributes, 'workflowId' | 'access' | 'enabled'>;

/** Reads the forms of all spaces, without the secret or its hash. */
export const readForms = async (
  repository: ISavedObjectsRepository
): Promise<FormUsageAttributes[]> => {
  const finder = repository.createPointInTimeFinder<FormUsageAttributes>({
    type: WORKFLOW_FORM_SAVED_OBJECT_TYPE,
    namespaces: ['*'],
    fields: ['workflowId', 'access', 'enabled'],
    perPage: PER_PAGE,
  });
  const forms: FormUsageAttributes[] = [];
  try {
    for await (const { saved_objects: page } of finder.find()) {
      forms.push(...page.map(({ attributes }) => attributes));
    }
  } finally {
    await finder.close();
  }
  return forms;
};

/** Throws on a partial result, so the task keeps the last full stats. */
const assertComplete = ({
  timed_out: timedOut,
  _shards: shards,
}: {
  timed_out: boolean;
  _shards: { failed?: number };
}): void => {
  if (timedOut || (shards.failed ?? 0) > 0) {
    throw new Error('Partial search result');
  }
};

interface PerFormAggregation {
  per_form: {
    after_key?: { workflowId: string };
    buckets: Array<{ key: { workflowId: string }; doc_count: number }>;
  };
}

/** Form runs of the last 30 days, per workflow. Pages through every workflow. */
const getSubmissionsPerWorkflow = async (
  esClient: ElasticsearchClient
): Promise<Map<string, number>> => {
  const submissions = new Map<string, number>();
  let after: { workflowId: string } | undefined;
  for (let page = 0; page < MAX_SUBMISSION_PAGES; page++) {
    const response = await esClient.search<unknown, PerFormAggregation>({
      index: [WORKFLOWS_EXECUTIONS_DATA_STREAM, WORKFLOWS_EXECUTIONS_INDEX],
      ignore_unavailable: true,
      allow_no_indices: true,
      size: 0,
      query: {
        bool: {
          filter: [
            { term: { triggeredBy: FORM_TRIGGER_SOURCE } },
            { range: { createdAt: { gte: SUBMISSION_WINDOW } } },
          ],
        },
      },
      aggs: {
        per_form: {
          composite: {
            size: PER_PAGE,
            sources: [{ workflowId: { terms: { field: 'workflowId' } } }],
            ...(after ? { after } : {}),
          },
        },
      },
    });
    assertComplete(response);
    const { buckets = [], after_key: afterKey } = response.aggregations?.per_form ?? {};
    for (const { key, doc_count: count } of buckets) {
      submissions.set(key.workflowId, count);
    }
    if (buckets.length < PER_PAGE || !afterKey) {
      return submissions;
    }
    after = afterKey;
  }
  throw new Error(`More than ${MAX_SUBMISSION_PAGES * PER_PAGE} workflows with form runs`);
};

/** The form triggers of the workflows that are not deleted. */
const getFormTriggers = async (esClient: ElasticsearchClient) => {
  const response = await esClient.search<{ definition?: Pick<WorkflowYaml, 'triggers'> }>({
    index: workflowIndexName,
    ignore_unavailable: true,
    size: MAX_FORM_TRIGGERS,
    _source: ['definition.triggers'],
    query: {
      bool: {
        filter: [{ term: { triggerTypes: 'form' } }],
        must_not: [{ exists: { field: 'deleted_at' } }],
      },
    },
  });
  assertComplete(response);
  return response.hits.hits.flatMap(
    ({ _source }) => _source?.definition?.triggers?.filter(isFormTrigger) ?? []
  );
};

/** Nearest-rank percentile of sorted values. */
const percentile = (sorted: number[], p: number): number =>
  sorted.length === 0 ? 0 : sorted[Math.ceil((p / 100) * sorted.length) - 1];

const increment = (counts: Record<string, number>, key: string) => {
  counts[key] = (counts[key] ?? 0) + 1;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const computeFormsUsage = async ({
  esClient,
  repository,
  canEncrypt,
}: {
  esClient: ElasticsearchClient;
  repository: ISavedObjectsRepository;
  canEncrypt: boolean;
}): Promise<FormsUsageTaskState> => {
  const [submissions, triggers, forms] = await Promise.all([
    getSubmissionsPerWorkflow(esClient),
    getFormTriggers(esClient),
    readForms(repository),
  ]);

  const counts = [...submissions.values()].sort((a, b) => a - b);
  const total = counts.reduce((sum, count) => sum + count, 0);
  const inRange = (min: number, max = Infinity) =>
    counts.filter((count) => count >= min && count <= max).length;

  const fieldCounts: number[] = [];
  const byType: Record<string, number> = {};
  const byWidget: Record<string, number> = {};
  for (const { inputs, ui } of triggers) {
    const properties = isRecord(inputs?.properties) ? inputs.properties : {};
    const names = Object.keys(properties);
    fieldCounts.push(names.length);
    for (const name of names) {
      const field = properties[name];
      const type = isRecord(field) ? field.type : undefined;
      increment(byType, typeof type === 'string' && JSON_SCHEMA_TYPES.has(type) ? type : 'other');
      increment(byWidget, ui?.[name]?.['ui:widget'] ?? 'default');
    }
  }

  return {
    submissions_30d: {
      forms_with_any: counts.length,
      total,
      min: counts[0] ?? 0,
      avg: counts.length === 0 ? 0 : total / counts.length,
      p50: percentile(counts, 50),
      p90: percentile(counts, 90),
      max: counts[counts.length - 1] ?? 0,
      forms_by_range: {
        '1_10': inRange(1, 10),
        '11_100': inRange(11, 100),
        '101_1000': inRange(101, 1000),
        over_1000: inRange(1001),
      },
    },
    online_without_submissions_30d: forms.filter(
      (form) => isFormOnline(form, canEncrypt) && !submissions.has(form.workflowId)
    ).length,
    fields: {
      max: Math.max(0, ...fieldCounts),
      avg:
        fieldCounts.length === 0
          ? 0
          : fieldCounts.reduce((sum, count) => sum + count, 0) / fieldCounts.length,
      by_type: byType,
      by_widget: byWidget,
    },
  };
};

export const registerFormsUsageTask = ({
  taskManager,
  getStartServices,
  canEncrypt,
  logger,
}: {
  taskManager: TaskManagerSetupContract;
  getStartServices: StartServicesAccessor;
  canEncrypt: boolean;
  logger: Logger;
}): void => {
  taskManager.registerTaskDefinitions({
    [FORMS_USAGE_TASK_TYPE]: {
      title: 'Workflow forms usage telemetry',
      timeout: '5m',
      stateSchemaByVersion,
      createTaskRunner: ({ taskInstance }: RunContext) => ({
        run: async () => {
          try {
            const [{ elasticsearch, savedObjects }] = await getStartServices();
            const state = await computeFormsUsage({
              esClient: elasticsearch.client.asInternalUser,
              repository: savedObjects.createInternalRepository([WORKFLOW_FORM_SAVED_OBJECT_TYPE]),
              canEncrypt,
            });
            // Spread: task state is a plain record.
            return { state: { ...state } };
          } catch (error) {
            // Keeps the last stats: the next daily run tries again.
            logger.warn(`Workflow forms usage task failed: ${error}`);
            return { state: taskInstance.state };
          }
        },
        cancel: async () => {},
      }),
    },
  });
};

export const scheduleFormsUsageTask = async (
  taskManager: TaskManagerStartContract,
  logger: Logger
): Promise<void> => {
  try {
    await taskManager.ensureScheduled({
      id: FORMS_USAGE_TASK_ID,
      taskType: FORMS_USAGE_TASK_TYPE,
      state: EMPTY_FORMS_USAGE_TASK_STATE,
      params: {},
      schedule: { interval: '1d' },
    });
  } catch (error) {
    logger.error(`Could not schedule ${FORMS_USAGE_TASK_ID}: ${error}`);
  }
};

/** The stats of the last task run, or empty stats before the first run. */
export const getFormsUsageTaskState = async (
  taskManager: TaskManagerStartContract
): Promise<FormsUsageTaskState> => {
  try {
    const { state } = await taskManager.get(FORMS_USAGE_TASK_ID);
    return { ...EMPTY_FORMS_USAGE_TASK_STATE, ...state };
  } catch {
    // The task is not scheduled yet, or task manager is not ready.
    return EMPTY_FORMS_USAGE_TASK_STATE;
  }
};

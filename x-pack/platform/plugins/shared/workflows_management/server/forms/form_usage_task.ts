/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pMap from 'p-map';
import { schema } from '@kbn/config-schema';
import { SavedObjectsUtils } from '@kbn/core/server';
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
import { getAllConditionalFields } from '@kbn/workflows/spec/lib/conditional_inputs';
import { WORKFLOW_FORM_SAVED_OBJECT_TYPE } from './form_saved_object';
import { WORKFLOWS_EXECUTIONS_DATA_STREAM, WORKFLOWS_EXECUTIONS_INDEX } from '../../common';
import type { WorkflowFormUsageReason } from '../../common/forms';
import { FormAccountCheckError } from '../lib/get_form_usage_reasons';
import type { FormUsageAttributes } from '../lib/get_form_usage_reasons';
import { workflowIndexName } from '../storage/workflow_storage';

export const FORMS_USAGE_TASK_TYPE = 'workflows_forms_usage';
export const FORMS_USAGE_TASK_ID = `Workflows-${FORMS_USAGE_TASK_TYPE}`;

const SUBMISSION_WINDOW = 'now-30d';
const PER_PAGE = 1000;
// Bounds the task reads. Field stats cover at most this many form triggers.
const MAX_FORM_TRIGGERS = 10_000;
// Bounds the pages of form runs: 100k workflows with a form run in 30 days.
const MAX_SUBMISSION_PAGES = 100;
// Bounds the status checks: each one reads the workflow, its binding and its service account.
const STATUS_CHECK_CONCURRENCY = 10;
// No check starts after the budget. A started check finishes: its 3 reads end by the request
// timeout of the Elasticsearch client, which leaves room under the task timeout of 5m.
const STATUS_CHECK_BUDGET_MS = 2 * 60 * 1000;
// The run fails, and keeps the last stats, when more than this share of the status checks throw.
const MAX_FAILED_CHECK_RATIO = 0.5;
/** One count per JSON Schema type. `other`: a field without one of these types. */
export interface FormFieldsByType {
  string: number;
  number: number;
  integer: number;
  boolean: number;
  array: number;
  object: number;
  other: number;
}

const fieldsByTypeSchema = schema.object({
  string: schema.number(),
  number: schema.number(),
  integer: schema.number(),
  boolean: schema.number(),
  array: schema.number(),
  object: schema.number(),
  other: schema.number(),
});

const emptyFieldsByType = (): FormFieldsByType => ({
  string: 0,
  number: 0,
  integer: 0,
  boolean: 0,
  array: 0,
  object: 0,
  other: 0,
});

/** One count per `ui:widget` of the form trigger schema. `default`: no widget set. `other`: a widget that is not in this list. */
export interface FormFieldsByWidget {
  default: number;
  text: number;
  textarea: number;
  email: number;
  uri: number;
  date: number;
  datetime: number;
  time: number;
  updown: number;
  range: number;
  radio: number;
  select: number;
  checkbox: number;
  checkboxes: number;
  toggle: number;
  hidden: number;
  other: number;
}

const fieldsByWidgetSchema = schema.object({
  default: schema.number(),
  text: schema.number(),
  textarea: schema.number(),
  email: schema.number(),
  uri: schema.number(),
  date: schema.number(),
  datetime: schema.number(),
  time: schema.number(),
  updown: schema.number(),
  range: schema.number(),
  radio: schema.number(),
  select: schema.number(),
  checkbox: schema.number(),
  checkboxes: schema.number(),
  toggle: schema.number(),
  hidden: schema.number(),
  other: schema.number(),
});

const emptyFieldsByWidget = (): FormFieldsByWidget => ({
  default: 0,
  text: 0,
  textarea: 0,
  email: 0,
  uri: 0,
  date: 0,
  datetime: 0,
  time: 0,
  updown: 0,
  range: 0,
  radio: 0,
  select: 0,
  checkbox: 0,
  checkboxes: 0,
  toggle: 0,
  hidden: 0,
  other: 0,
});

/** One count per reason. Written out, because the telemetry schema check cannot read a mapped type. */
export interface FormsOfflineByReason {
  workflows_unavailable: number;
  forms_disabled: number;
  encryption_unavailable: number;
  form_disabled: number;
  workflow_not_found: number;
  stale_form: number;
  workflow_disabled: number;
  workflow_invalid: number;
  trigger_missing: number;
  workflow_private: number;
  no_service_account: number;
  service_accounts_disabled: number;
  not_bound: number;
  service_account_missing: number;
  service_account_disabled: number;
  service_account_not_assumable: number;
  unknown: number;
}

const reasonCountsSchema = schema.object({
  workflows_unavailable: schema.number(),
  forms_disabled: schema.number(),
  encryption_unavailable: schema.number(),
  form_disabled: schema.number(),
  workflow_not_found: schema.number(),
  stale_form: schema.number(),
  workflow_disabled: schema.number(),
  workflow_invalid: schema.number(),
  trigger_missing: schema.number(),
  workflow_private: schema.number(),
  no_service_account: schema.number(),
  service_accounts_disabled: schema.number(),
  not_bound: schema.number(),
  service_account_missing: schema.number(),
  service_account_disabled: schema.number(),
  service_account_not_assumable: schema.number(),
  unknown: schema.number(),
});

const emptyReasonCounts = (): FormsOfflineByReason => ({
  workflows_unavailable: 0,
  forms_disabled: 0,
  encryption_unavailable: 0,
  form_disabled: 0,
  workflow_not_found: 0,
  stale_form: 0,
  workflow_disabled: 0,
  workflow_invalid: 0,
  trigger_missing: 0,
  workflow_private: 0,
  no_service_account: 0,
  service_accounts_disabled: 0,
  not_bound: 0,
  service_account_missing: 0,
  service_account_disabled: 0,
  service_account_not_assumable: 0,
  unknown: 0,
});

const stateSchemaV1 = schema.object({
  forms_total: schema.number(),
  forms_checked: schema.number(),
  truncated: schema.boolean(),
  forms_online: schema.number(),
  forms_offline: schema.number(),
  forms_not_published: schema.number(),
  forms_offline_by_reason: reasonCountsSchema,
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
    by_type: fieldsByTypeSchema,
    by_widget: fieldsByWidgetSchema,
  }),
});

/**
 * Per-form stats without ids or names. The `workflows_forms` collector reports them. A plain
 * interface, because the telemetry schema check cannot read a `TypeOf` type.
 */
export interface FormsUsageTaskState {
  forms_total: number;
  forms_checked: number;
  truncated: boolean;
  forms_online: number;
  forms_offline: number;
  forms_not_published: number;
  forms_offline_by_reason: FormsOfflineByReason;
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
    by_type: FormFieldsByType;
    by_widget: FormFieldsByWidget;
  };
}

export const EMPTY_FORMS_USAGE_TASK_STATE: FormsUsageTaskState = {
  forms_total: 0,
  forms_checked: 0,
  truncated: false,
  forms_online: 0,
  forms_offline: 0,
  forms_not_published: 0,
  forms_offline_by_reason: emptyReasonCounts(),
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
  fields: { max: 0, avg: 0, by_type: emptyFieldsByType(), by_widget: emptyFieldsByWidget() },
};

const stateSchemaByVersion = {
  1: {
    up: (state: Record<string, unknown>) => ({ ...EMPTY_FORMS_USAGE_TASK_STATE, ...state }),
    schema: stateSchemaV1,
  },
};

export interface FormUsageObject {
  attributes: FormUsageAttributes;
  spaceId: string;
}

/** Returns why a published form does not serve now. No reason means the form is online. */
export type CheckFormUsage = (
  form: FormUsageAttributes,
  spaceId: string
) => Promise<WorkflowFormUsageReason[]>;

/** Reads the forms of all spaces, without the link token or its hash. */
export const readForms = async (
  repository: ISavedObjectsRepository
): Promise<FormUsageObject[]> => {
  const finder = repository.createPointInTimeFinder<FormUsageAttributes>({
    type: WORKFLOW_FORM_SAVED_OBJECT_TYPE,
    namespaces: ['*'],
    fields: ['workflowId', 'formId', 'access', 'enabled', 'workflowCreatedAt'],
    perPage: PER_PAGE,
  });
  const forms: FormUsageObject[] = [];
  try {
    for await (const { saved_objects: page } of finder.find()) {
      for (const { attributes, namespaces } of page) {
        forms.push({ attributes, spaceId: SavedObjectsUtils.namespaceIdToString(namespaces?.[0]) });
      }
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
  esClient: ElasticsearchClient,
  signal?: AbortSignal
): Promise<Map<string, number>> => {
  const submissions = new Map<string, number>();
  let after: { workflowId: string } | undefined;
  for (let page = 0; page < MAX_SUBMISSION_PAGES; page++) {
    const response = await esClient.search<unknown, PerFormAggregation>(
      {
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
            // A deleted execution stays in the data stream as a doc with `deleted: true`.
            must_not: [{ term: { deleted: true } }],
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
      },
      { signal }
    );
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
const getFormTriggers = async (esClient: ElasticsearchClient, signal?: AbortSignal) => {
  const response = await esClient.search<{ definition?: Pick<WorkflowYaml, 'triggers'> }>(
    {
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
    },
    { signal }
  );
  assertComplete(response);
  return response.hits.hits.flatMap(
    ({ _source }) => _source?.definition?.triggers?.filter(isFormTrigger) ?? []
  );
};

/** Nearest-rank percentile of sorted values. */
const percentile = (sorted: number[], p: number): number =>
  sorted.length === 0 ? 0 : sorted[Math.ceil((p / 100) * sorted.length) - 1];

/** Narrows a value to a key of the fixed counts. */
const isKeyOf = <T extends object>(counts: T, key: unknown): key is keyof T =>
  typeof key === 'string' && Object.hasOwn(counts, key);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

type FormStatusCounts = Pick<
  FormsUsageTaskState,
  | 'forms_total'
  | 'forms_checked'
  | 'truncated'
  | 'forms_online'
  | 'forms_offline'
  | 'forms_not_published'
  | 'forms_offline_by_reason'
>;

/**
 * Runs the full status check on each published form, until the time budget ends. A check that
 * throws counts as offline with the reason `unknown`, so one form cannot fail the run. The run
 * fails when most checks throw: the cause is then the backend, not the forms. No check starts
 * after task manager cancels the run. A run that fails keeps the last stats.
 */
const countFormStatuses = async ({
  forms,
  checkForm,
  budgetMs,
  signal,
  logger,
}: {
  forms: FormUsageObject[];
  checkForm: CheckFormUsage;
  budgetMs: number;
  signal?: AbortSignal;
  logger: Logger;
}): Promise<{ counts: FormStatusCounts; onlineForms: FormUsageObject[] }> => {
  const deadline = Date.now() + budgetMs;
  const published = forms.filter(({ attributes }) => attributes.access != null);
  const byReason = emptyReasonCounts();
  const onlineForms: FormUsageObject[] = [];
  let offline = 0;
  let skipped = 0;
  let failed = 0;
  let firstError: unknown;
  await pMap(
    published,
    async (form) => {
      signal?.throwIfAborted();
      if (Date.now() >= deadline) {
        skipped++;
        return;
      }
      const reasons = await checkForm(form.attributes, form.spaceId).catch(
        (error): WorkflowFormUsageReason[] => {
          if (failed++ === 0) firstError = error;
          return [...(error instanceof FormAccountCheckError ? error.reasons : []), 'unknown'];
        }
      );
      if (reasons.length === 0) {
        onlineForms.push(form);
        return;
      }
      offline++;
      for (const reason of new Set(reasons)) {
        byReason[reason]++;
      }
    },
    { concurrency: STATUS_CHECK_CONCURRENCY }
  );
  if (failed > 0) {
    const checked = published.length - skipped;
    const message = `${failed} of ${checked} form status checks failed. First error: ${firstError}`;
    if (failed > checked * MAX_FAILED_CHECK_RATIO) throw new Error(message);
    logger.warn(message);
  }
  return {
    onlineForms,
    counts: {
      forms_total: forms.length,
      forms_checked: forms.length - skipped,
      truncated: skipped > 0,
      forms_online: onlineForms.length,
      forms_offline: offline,
      forms_not_published: forms.length - published.length,
      forms_offline_by_reason: byReason,
    },
  };
};

export const computeFormsUsage = async ({
  esClient,
  repository,
  checkForm,
  budgetMs = STATUS_CHECK_BUDGET_MS,
  signal,
  logger,
}: {
  esClient: ElasticsearchClient;
  repository: ISavedObjectsRepository;
  checkForm: CheckFormUsage;
  budgetMs?: number;
  /** The abort signal of the task run. */
  signal?: AbortSignal;
  logger: Logger;
}): Promise<FormsUsageTaskState> => {
  const [submissions, triggers, forms] = await Promise.all([
    getSubmissionsPerWorkflow(esClient, signal),
    getFormTriggers(esClient, signal),
    readForms(repository),
  ]);
  const { counts: statusCounts, onlineForms } = await countFormStatuses({
    forms,
    checkForm,
    budgetMs,
    signal,
    logger,
  });

  const counts = [...submissions.values()].sort((a, b) => a - b);
  const total = counts.reduce((sum, count) => sum + count, 0);
  const inRange = (min: number, max = Infinity) =>
    counts.filter((count) => count >= min && count <= max).length;

  const fieldCounts: number[] = [];
  const byType = emptyFieldsByType();
  const byWidget = emptyFieldsByWidget();
  for (const { inputs, ui } of triggers) {
    // The root fields and the fields of every `if` branch, as the form route counts them.
    const allFields = getAllConditionalFields(inputs)?.properties;
    const properties = isRecord(allFields) ? allFields : {};
    const names = Object.keys(properties);
    fieldCounts.push(names.length);
    for (const name of names) {
      const field = properties[name];
      const type = isRecord(field) ? field.type : undefined;
      const widget = ui?.[name]?.['ui:widget'] ?? 'default';
      byType[isKeyOf(byType, type) ? type : 'other']++;
      byWidget[isKeyOf(byWidget, widget) ? widget : 'other']++;
    }
  }

  return {
    ...statusCounts,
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
    online_without_submissions_30d: onlineForms.filter(
      ({ attributes }) => !submissions.has(attributes.workflowId)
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
  createCheckForm,
  logger,
}: {
  taskManager: TaskManagerSetupContract;
  getStartServices: StartServicesAccessor;
  /** Builds the status check of one run. */
  createCheckForm: () => Promise<CheckFormUsage>;
  logger: Logger;
}): void => {
  taskManager.registerTaskDefinitions({
    [FORMS_USAGE_TASK_TYPE]: {
      title: 'Workflow forms usage telemetry',
      timeout: '5m',
      stateSchemaByVersion,
      createTaskRunner: ({ taskInstance, signal }: RunContext) => ({
        run: async () => {
          try {
            const [[{ elasticsearch, savedObjects }], checkForm] = await Promise.all([
              getStartServices(),
              createCheckForm(),
            ]);
            const state = await computeFormsUsage({
              esClient: elasticsearch.client.asInternalUser,
              repository: savedObjects.createInternalRepository([WORKFLOW_FORM_SAVED_OBJECT_TYPE]),
              checkForm,
              signal,
              logger,
            });
            // Spread: task state is a plain record.
            return { state: { ...state } };
          } catch (error) {
            // Keeps the last stats: the next daily run tries again.
            logger.warn(`Workflow forms usage task failed: ${error}`);
            return { state: taskInstance.state };
          }
        },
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

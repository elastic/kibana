/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient } from '@kbn/scout-security';
import { readFileSync } from 'fs';
import { join } from 'path';
import { REPO_ROOT } from '@kbn/repo-info';
import { expect } from '@kbn/scout-security/api';
import type { WorkflowExecutionDto } from '@kbn/workflows';
import { deleteWorkflow, getExecution, runWorkflow, waitForExecution } from '../helpers';
import type { ApiClient } from '../helpers';
import { ALERTS_ALIAS, deleteAlerts, seedAlerts } from './alert_docs';
import type { AlertSpec, SeededAlert } from './alert_docs';
import type { MockModel, MockReplyOrBuilder } from './mock_model';

const LIBRARY_INSTALL_ROUTE = '/internal/workflows/library/templates/install';
const LIBRARY_TEMPLATE_FILE = join(
  REPO_ROOT,
  'src/platform/packages/shared/kbn-workflows/managed/definitions/alert_analysis/alert_analysis_library_template.yaml'
);
const SETTINGS_ROUTE = '/internal/security_solution/alert_analysis_workflow/settings';
const INFERENCE_SETTINGS_ROUTE = '/internal/search_inference_endpoints/settings';
const INFERENCE_SETTINGS_API_VERSION = '1';
/** The row a saved model on the Alert Analysis template feature lives in. It wins over a tier row. */
const TEMPLATE_MODELS_FEATURE_ID = 'alertzero_template_models';
const NOTES_ROUTE = '/api/note';
const NOTES_API_VERSION = '2023-10-31';
const OUTPUT_STEP_ID = 'emit_workflow_output';
const EXECUTION_TIMEOUT_MS = 240_000;

/** The two ways that the workflow is called: by the `alert` trigger, or by the Worker. */
export type ContractPath = 'standalone' | 'worker';

/** What the space configuration holds when a scenario starts. */
export interface ContractSettings {
  workflowEnabled: boolean;
  /** When false, the configuration has no connector. */
  hasConnector: boolean;
  autoCloseEnabled: boolean;
  autoCloseConfidenceScoreMinThreshold: number;
  autoCloseConfidenceScoreMaxThreshold: number;
  tagPrefix: string;
}

export const DEFAULT_CONTRACT_SETTINGS: ContractSettings = {
  workflowEnabled: true,
  hasConnector: true,
  autoCloseEnabled: false,
  autoCloseConfidenceScoreMinThreshold: 0.9,
  autoCloseConfidenceScoreMaxThreshold: 1,
  tagPrefix: 'contract-baseline',
};

export interface ScenarioContext {
  idOf: (key: string) => string;
}

export interface ContractScenario {
  id: string;
  description: string;
  paths: ContractPath[];
  alerts: AlertSpec[];
  settings?: Partial<ContractSettings>;
  /** One reply per expected model call, in order. */
  replies: (context: ScenarioContext) => MockReplyOrBuilder[];
}

/**
 * A copy of the workflow that must behave like the original. The original is the first target.
 * `prepareInputs` adds the inputs that the copy needs on top of the shared ones.
 */
export interface ContractTarget {
  label: string;
  workflowId: string;
  paths: ContractPath[];
  /**
   * How the run gets its model. `space-settings` (the default) writes the space's Alert Analysis
   * settings, which the original reads. `feature-override` maps the given model feature to the
   * mock model instead, for a copy that reads no space setting and resolves its model by tier.
   */
  model?: { kind: 'space-settings' } | { kind: 'feature-override'; featureId: string };
  /** The copy has no `calledByWorker` input, because every run is a Worker run. */
  omitCalledByWorker?: boolean;
  /** Scenarios that only make sense for the settings of the original, so the copy skips them. */
  excludedScenarioIds?: string[];
  /**
   * Install the workflow library template for each scenario, with the scenario's settings as the
   * install values, and run that copy. The copy reads no space setting, so none are written.
   */
  installFromLibraryTemplate?: boolean;
  /**
   * The output fields the copy emits. The original's expected output is cut down to these, because
   * the copy leaves out the fields that only the Worker read. Every other field is compared as is.
   */
  outputFields?: string[];
  prepareInputs?: (args: {
    path: ContractPath;
    settings: ContractSettings;
  }) => Record<string, unknown>;
}

const workerInputs = ({ path, settings }: { path: ContractPath; settings: ContractSettings }) =>
  path === 'worker'
    ? {
        autoCloseEnabled: settings.autoCloseEnabled,
        autoCloseConfidenceScoreMinThreshold: settings.autoCloseConfidenceScoreMinThreshold,
        tagPrefix: settings.tagPrefix,
      }
    : {};

export const ORIGINAL_TARGET: ContractTarget = {
  label: 'original',
  workflowId: 'system-security-alert-analysis',
  paths: ['standalone', 'worker'],
  prepareInputs: workerInputs,
};

/**
 * The AlertZero-owned copy. It must match the original's `worker/*` results. `workflow-disabled`
 * and `no-connector` test settings that the copy does not have, so they are left out.
 */
export const ALERTZERO_FLOOR_TARGET: ContractTarget = {
  label: 'alertzero floor copy',
  workflowId: 'system-security-floor-alert-analysis',
  paths: ['worker'],
  model: { kind: 'feature-override', featureId: 'alertzero_efficient' },
  omitCalledByWorker: true,
  excludedScenarioIds: ['workflow-disabled', 'no-connector'],
  prepareInputs: workerInputs,
};

/**
 * The workflow that the library publishes. It has no worker path and no space settings, so it
 * must match the original's `standalone/*` results with the settings given as install values.
 * `workflow-disabled` and `no-connector` test settings that it does not have.
 */
export const LIBRARY_TARGET: ContractTarget = {
  label: 'library copy',
  workflowId: '<installed per scenario>',
  paths: ['standalone'],
  installFromLibraryTemplate: true,
  excludedScenarioIds: ['workflow-disabled', 'no-connector'],
  outputFields: ['auto_closed_ids', 'connector_id', 'agent_id', 'conversation_ids'],
};

/** The expected result as it applies to a target: its output cut to the fields the target emits. */
export const expectedForTarget = (
  expected: ScenarioResult,
  target: ContractTarget
): ScenarioResult => {
  const { outputFields } = target;
  if (!outputFields || typeof expected.output !== 'object' || expected.output === null) {
    return expected;
  }
  const output = expected.output as Record<string, unknown>;
  return {
    ...expected,
    output: Object.fromEntries(
      Object.entries(output).filter(([name]) => outputFields.includes(name))
    ),
  };
};

interface NoteDto {
  note?: string;
}

/** What one alert looks like after a run, with the per-run values removed. */
export interface AlertOutcome {
  tags: string[];
  status?: string;
  closeReason?: string;
  noteCount: number;
  noteText?: string;
}

export interface ScenarioResult {
  executionStatus: string;
  executionError?: string;
  failedSteps: string[];
  modelCalls: Array<{ alertCount: number; alertKeys?: string[] }>;
  unusedReplies: number;
  unexpectedCalls: number;
  output: unknown;
  alerts: Record<string, AlertOutcome>;
}

export interface ContractContext {
  apiClient: ApiClient;
  esClient: EsClient;
  headers: Record<string, string>;
  mockModel: MockModel;
}

export const createContractContext = (
  apiClient: ApiClient,
  esClient: EsClient,
  headers: Record<string, string>,
  mockModel: MockModel
): ContractContext => ({ apiClient, esClient, headers, mockModel });

const noteHeaders = (headers: Record<string, string>) => ({
  ...headers,
  'elastic-api-version': NOTES_API_VERSION,
});

const settingsHeaders = (headers: Record<string, string>) => ({
  ...headers,
  'elastic-api-version': '1',
});

/** The settings the default space has now, in the shape that the settings route accepts back. */
export const readSettings = async (
  apiClient: ApiClient,
  headers: Record<string, string>
): Promise<Record<string, unknown>> => {
  const response = await apiClient.get(SETTINGS_ROUTE, {
    headers: settingsHeaders(headers),
    responseType: 'json',
  });
  expect(response).toHaveStatusCode(200);
  return (response.body as { settings: Record<string, unknown> }).settings;
};

export const restoreSettings = async (
  apiClient: ApiClient,
  headers: Record<string, string>,
  settings: Record<string, unknown>
): Promise<void> => {
  const response = await apiClient.put(SETTINGS_ROUTE, {
    headers: settingsHeaders(headers),
    responseType: 'json',
    body: settings,
  });
  expect(response).toHaveStatusCode(200);
};

const applySettings = async ({
  apiClient,
  headers,
  mockModel,
  settings,
}: Pick<ContractContext, 'apiClient' | 'headers' | 'mockModel'> & {
  settings: ContractSettings;
}): Promise<void> => {
  const response = await apiClient.put(SETTINGS_ROUTE, {
    headers: settingsHeaders(headers),
    responseType: 'json',
    body: {
      workflowEnabled: settings.workflowEnabled,
      ...(settings.hasConnector ? { connectorId: mockModel.connectorId } : {}),
      agentId: 'elastic-ai-agent',
      createConversation: false,
      usePrompt: true,
      autoCloseEnabled: settings.autoCloseEnabled,
      autoCloseConfidenceScoreMinThreshold: settings.autoCloseConfidenceScoreMinThreshold,
      autoCloseConfidenceScoreMaxThreshold: settings.autoCloseConfidenceScoreMaxThreshold,
      tagPrefix: settings.tagPrefix,
    },
  });
  expect(response).toHaveStatusCode(200);
};

interface InferenceFeatureRow {
  feature_id: string;
  endpoints: Array<{ id: string }>;
}

const inferenceHeaders = (headers: Record<string, string>) => ({
  ...headers,
  'kbn-xsrf': 'true',
  'x-elastic-internal-origin': 'kibana',
  'elastic-api-version': INFERENCE_SETTINGS_API_VERSION,
});

const readInferenceFeatures = async (
  apiClient: ApiClient,
  headers: Record<string, string>
): Promise<InferenceFeatureRow[]> => {
  const response = await apiClient.get(INFERENCE_SETTINGS_ROUTE, {
    headers: inferenceHeaders(headers),
    responseType: 'json',
  });
  expect(response).toHaveStatusCode(200);
  return (response.body as { data?: { features?: InferenceFeatureRow[] } }).data?.features ?? [];
};

const writeInferenceFeatures = async (
  apiClient: ApiClient,
  headers: Record<string, string>,
  features: InferenceFeatureRow[]
): Promise<void> => {
  const response = await apiClient.put(INFERENCE_SETTINGS_ROUTE, {
    headers: inferenceHeaders(headers),
    responseType: 'json',
    body: { features },
  });
  expect(response).toHaveStatusCode(200);
};

/**
 * Maps one model feature to the mock model and returns the rows that were there, to put back.
 * The Alert Analysis template row is dropped for the run: a model saved there wins over the tier
 * row, so a leftover would hide a wrong tier id in the workflow instead of failing the scenario.
 */
const mapFeatureToMockModel = async ({
  apiClient,
  headers,
  featureId,
  connectorId,
}: {
  apiClient: ApiClient;
  headers: Record<string, string>;
  featureId: string;
  connectorId: string;
}): Promise<InferenceFeatureRow[]> => {
  const original = await readInferenceFeatures(apiClient, headers);
  await writeInferenceFeatures(apiClient, headers, [
    ...original.filter(
      ({ feature_id: id }) => id !== featureId && id !== TEMPLATE_MODELS_FEATURE_ID
    ),
    { feature_id: featureId, endpoints: [{ id: connectorId }] },
  ]);
  return original;
};

/** Installs the template with the scenario's settings as install values; returns the workflow id. */
const installLibraryWorkflow = async ({
  apiClient,
  headers,
  mockModel,
  settings,
}: Pick<ContractContext, 'apiClient' | 'headers' | 'mockModel'> & {
  settings: ContractSettings;
}): Promise<string> => {
  const response = await apiClient.post(LIBRARY_INSTALL_ROUTE, {
    headers: { ...headers, 'elastic-api-version': '1' },
    responseType: 'json',
    body: {
      yaml: readFileSync(LIBRARY_TEMPLATE_FILE, 'utf8'),
      values: {
        'use-prompt': true,
        'connector-id': mockModel.connectorId,
        'agent-id': 'elastic-ai-agent',
        'create-conversation': false,
        'auto-close-enabled': settings.autoCloseEnabled,
        'auto-close-min-threshold': settings.autoCloseConfidenceScoreMinThreshold,
        'auto-close-max-threshold': settings.autoCloseConfidenceScoreMaxThreshold,
        'tag-prefix': settings.tagPrefix,
      },
    },
  });
  expect(response).toHaveStatusCode(200);
  return (response.body as { workflowId: string }).workflowId;
};

const readNotes = async (
  apiClient: ApiClient,
  headers: Record<string, string>,
  alertId: string
): Promise<NoteDto[]> => {
  const response = await apiClient.get(`${NOTES_ROUTE}?documentIds=${alertId}`, {
    headers: noteHeaders(headers),
    responseType: 'json',
  });
  return (response.body as { notes?: NoteDto[] }).notes ?? [];
};

/** The notes live in a restricted system index, so they are removed through the notes API. */
const deleteNotes = async (
  apiClient: ApiClient,
  headers: Record<string, string>,
  alertIds: string[]
): Promise<void> => {
  const noteIds: string[] = [];
  for (const alertId of alertIds) {
    const response = await apiClient.get(`${NOTES_ROUTE}?documentIds=${alertId}`, {
      headers: noteHeaders(headers),
      responseType: 'json',
    });
    const { notes = [] } = response.body as { notes?: Array<{ noteId?: string }> };
    noteIds.push(...notes.flatMap(({ noteId }) => (noteId ? [noteId] : [])));
  }
  if (noteIds.length === 0) {
    return;
  }
  const response = await apiClient.delete(NOTES_ROUTE, {
    headers: noteHeaders(headers),
    responseType: 'json',
    body: { noteIds },
  });
  expect(response).toHaveStatusCode(200);
};

/** Removes what changes on every run: execution links, timestamps, token counts and connector ids. */
const normalizeNote = (note: string): string =>
  note
    .replace(/^✅ \[[^\]]*\]\([^)]*\)/, '✅ [workflow:<execution>](<url>)')
    .replace(/- (Input|Output|Total) tokens: \d+/g, '- $1 tokens: <n>')
    .replace(/### Timestamp\s+[\s\S]*$/, '### Timestamp\n<time>')
    .replace(/\/s\/[^/\s)]*\/app\/agent_builder\/conversations\/[^\s)]+/g, '<conversation>');

const readOutput = (execution: WorkflowExecutionDto): unknown =>
  [...execution.stepExecutions]
    .reverse()
    .find(({ stepId, output }) => stepId === OUTPUT_STEP_ID && output != null)?.output;

const readFailedSteps = (execution: WorkflowExecutionDto): string[] =>
  [
    ...new Set(
      execution.stepExecutions
        .filter(({ status }) => String(status).toLowerCase() === 'failed')
        .map(({ stepId }) => stepId)
    ),
  ].sort();

const buildInputs = ({
  path,
  seeded,
  extra,
  omitCalledByWorker,
}: {
  path: ContractPath;
  seeded: SeededAlert[];
  extra: Record<string, unknown>;
  omitCalledByWorker?: boolean;
}): Record<string, unknown> =>
  path === 'standalone'
    ? {
        ...extra,
        event: {
          triggerType: 'alert',
          alertIds: seeded.map(({ id, index }) => ({ _id: id, _index: index })),
        },
      }
    : {
        ...extra,
        ...(omitCalledByWorker ? {} : { calledByWorker: true }),
        alerts: seeded.map(({ callerAlert }) => callerAlert),
      };

/**
 * Runs one scenario against one target and path, and returns the result without the values that
 * change between runs. Alert ids, connector ids and execution ids are replaced by stable names.
 */
export const runScenario = async ({
  context,
  target,
  path,
  scenario,
}: {
  context: ContractContext;
  target: ContractTarget;
  path: ContractPath;
  scenario: ContractScenario;
}): Promise<ScenarioResult> => {
  const { apiClient, esClient, headers, mockModel } = context;
  const scenarioId = `${scenario.id}-${path}`;
  const settings = { ...DEFAULT_CONTRACT_SETTINGS, ...scenario.settings };
  const idOf = (key: string) => `${scenarioId}.${key}`;

  const seeded = await seedAlerts({ esClient, scenarioId, alerts: scenario.alerts });
  const alertIds = seeded.map(({ id }) => id);
  let originalInferenceFeatures: InferenceFeatureRow[] | undefined;
  let installedWorkflowId: string | undefined;
  try {
    await deleteNotes(apiClient, headers, alertIds);
    if (target.installFromLibraryTemplate) {
      installedWorkflowId = await installLibraryWorkflow({
        apiClient,
        headers,
        mockModel,
        settings,
      });
    } else if (target.model?.kind === 'feature-override') {
      originalInferenceFeatures = await mapFeatureToMockModel({
        apiClient,
        headers,
        featureId: target.model.featureId,
        connectorId: mockModel.connectorId,
      });
    } else {
      await applySettings({ apiClient, headers, mockModel, settings });
    }
    mockModel.reset();
    mockModel.queueReplies(scenario.replies({ idOf }));

    const executionId = await runWorkflow(
      apiClient,
      headers,
      installedWorkflowId ?? target.workflowId,
      buildInputs({
        path,
        seeded,
        extra: target.prepareInputs?.({ path, settings }) ?? {},
        omitCalledByWorker: target.omitCalledByWorker,
      })
    );
    await waitForExecution(apiClient, headers, executionId, EXECUTION_TIMEOUT_MS);
    const execution = await getExecution(apiClient, headers, executionId);

    await esClient.indices.refresh({ index: ALERTS_ALIAS });
    const outcomes: Record<string, AlertOutcome> = {};
    for (const { id, key } of seeded) {
      const { hits } = await esClient.search({
        index: ALERTS_ALIAS,
        query: { ids: { values: [id] } },
        fields: [
          'kibana.alert.workflow_tags',
          'kibana.alert.workflow_status',
          'kibana.alert.workflow_reason',
        ],
        _source: false,
      });
      const fields = (hits.hits[0]?.fields ?? {}) as Record<string, unknown[] | undefined>;
      const notes = await readNotes(apiClient, headers, id);
      const verdictNote = notes.find(({ note }) => note?.includes('## Automated Alert Analysis'));
      outcomes[key] = {
        tags: [...((fields['kibana.alert.workflow_tags'] as string[] | undefined) ?? [])].sort(),
        status: fields['kibana.alert.workflow_status']?.[0] as string | undefined,
        closeReason: fields['kibana.alert.workflow_reason']?.[0] as string | undefined,
        noteCount: notes.length,
        noteText: verdictNote?.note ? normalizeNote(verdictNote.note) : undefined,
      };
    }

    const keyOf = (id: string) =>
      id.startsWith(`${scenarioId}.`) ? id.slice(scenarioId.length + 1) : id;
    const result: ScenarioResult = {
      executionStatus: String(execution.status),
      ...(execution.error ? { executionError: JSON.stringify(execution.error) } : {}),
      failedSteps: readFailedSteps(execution),
      modelCalls: mockModel.calls().map(({ alertIds: ids }) => ({
        alertCount: ids.length,
        ...(ids.length <= 5 ? { alertKeys: ids.map(keyOf).sort() } : {}),
      })),
      unusedReplies: mockModel.unusedReplies(),
      unexpectedCalls: mockModel.unexpectedCalls(),
      output: readOutput(execution),
      alerts: outcomes,
    };

    return JSON.parse(
      JSON.stringify(result)
        .split(`${scenarioId}.`)
        .join('')
        .split(mockModel.connectorId)
        .join('<connector>')
        .split(executionId)
        .join('<execution>')
    ) as ScenarioResult;
  } finally {
    try {
      if (originalInferenceFeatures) {
        await writeInferenceFeatures(apiClient, headers, originalInferenceFeatures);
      }
      if (installedWorkflowId) {
        await deleteWorkflow(apiClient, headers, installedWorkflowId);
      }
    } finally {
      await deleteNotes(apiClient, headers, alertIds);
      await deleteAlerts(esClient, alertIds);
    }
  }
};

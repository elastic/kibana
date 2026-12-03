/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import type { WorkflowExecutionDto } from '@kbn/workflows';
import { getExecution, runWorkflow, waitForExecution } from '../helpers';
import type { ApiClient } from '../helpers';
import { ALERTS_BACKING_INDEX, deleteAlerts, seedAlerts } from './alert_docs';
import type { AlertSpec, SeededAlert } from './alert_docs';
import type { MockModel, MockReplyOrBuilder } from './mock_model';

const SETTINGS_ROUTE = '/internal/security_solution/alert_analysis_workflow/settings';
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
  prepareInputs?: (args: {
    path: ContractPath;
    settings: ContractSettings;
  }) => Record<string, unknown>;
}

export const ORIGINAL_TARGET: ContractTarget = {
  label: 'original',
  workflowId: 'system-security-alert-analysis',
  paths: ['standalone', 'worker'],
  prepareInputs: ({ path, settings }) =>
    path === 'worker'
      ? {
          autoCloseEnabled: settings.autoCloseEnabled,
          autoCloseConfidenceScoreMinThreshold: settings.autoCloseConfidenceScoreMinThreshold,
          tagPrefix: settings.tagPrefix,
        }
      : {},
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
}: {
  path: ContractPath;
  seeded: SeededAlert[];
  extra: Record<string, unknown>;
}): Record<string, unknown> =>
  path === 'standalone'
    ? {
        ...extra,
        event: {
          triggerType: 'alert',
          alertIds: seeded.map(({ id }) => ({ _id: id, _index: ALERTS_BACKING_INDEX })),
        },
      }
    : { ...extra, calledByWorker: true, alerts: seeded.map(({ callerAlert }) => callerAlert) };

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
  try {
    await deleteNotes(apiClient, headers, alertIds);
    await applySettings({ apiClient, headers, mockModel, settings });
    mockModel.reset();
    mockModel.queueReplies(scenario.replies({ idOf }));

    const executionId = await runWorkflow(
      apiClient,
      headers,
      target.workflowId,
      buildInputs({
        path,
        seeded,
        extra: target.prepareInputs?.({ path, settings }) ?? {},
      })
    );
    await waitForExecution(apiClient, headers, executionId, EXECUTION_TIMEOUT_MS);
    const execution = await getExecution(apiClient, headers, executionId);

    await esClient.indices.refresh({ index: ALERTS_BACKING_INDEX });
    const outcomes: Record<string, AlertOutcome> = {};
    for (const { id, key } of seeded) {
      const { hits } = await esClient.search({
        index: ALERTS_BACKING_INDEX,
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
    await deleteNotes(apiClient, headers, alertIds);
    await deleteAlerts(esClient, alertIds);
  }
};

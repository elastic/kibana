/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { KbnClientRequesterError } from '@kbn/kbn-client';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  ALERTZERO_BALANCED_INFERENCE_FEATURE_ID,
  ALERTZERO_EFFICIENT_INFERENCE_FEATURE_ID,
  ALERTZERO_ENABLED_SETTING_ID,
  ALERTZERO_FRONTIER_INFERENCE_FEATURE_ID,
  ALERTZERO_TEMPLATE_INFERENCE_FEATURE_ID,
  ALERTZERO_WORKERS_URL,
  API_VERSIONS,
  SECURITY_ROLE_API_VERSION,
  SECURITY_SERVICE_ACCOUNT_URL,
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID,
  SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID,
  SYSTEM_SECURITY_WORKER_FLOOR_ATTACK_DISCOVERY_ID,
  SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID,
  WORKER_SERVICE_ACCOUNT_NAMES,
  buildSecurityRoleUrl,
  buildWorkerUrl,
  getWorkerRoleName,
} from '@kbn/alertzero-common';
import {
  CONTEXT_ENGINE_ENABLED_SETTING_ID,
  GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR,
  GEN_AI_SETTINGS_TOKEN_USAGE_TRACKING,
  SECURITY_SOLUTION_ALERT_ANALYSIS_WORKFLOW_ENABLED,
} from '@kbn/management-settings-ids';
import type { AuthHeaders, KibanaRequester } from './auth';

/**
 * The Workers a serverless project can run. Continuous Threat Hunt is left out: its enable is
 * refused there by the threat-intel embedding gate.
 */
export const DEFAULT_WORKER_IDS: readonly string[] = [
  SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID,
  SYSTEM_SECURITY_WORKER_FLOOR_ATTACK_DISCOVERY_ID,
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID,
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
  SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID,
];

/**
 * Schedule overrides for short perf / cost runs. Product defaults (triage 15m, coverage 1h,
 * tuning 2h, Attack Discovery 24h) leave almost no LLM work in a ~20m Geneve window, and
 * Attack Discovery, with the FP/TP review it fans out, never runs at all. Attack Discovery
 * prorates its alert cap to the interval, with a floor, so a short interval still generates.
 */
export const PERF_WORKER_SCHEDULE_INTERVALS: Readonly<Record<string, string>> = {
  [SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID]: '1m',
  [SYSTEM_SECURITY_WORKER_FLOOR_ATTACK_DISCOVERY_ID]: '15m',
  [SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID]: '15m',
  [SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID]: '15m',
};

/** Off in a new space; without it every Attack Discovery generation fails while the run completes. */
const ATTACK_DISCOVERY_WORKFLOWS_SETTING_ID = 'securitySolution:enableAttackDiscoveryWorkflows';

/**
 * Agent Builder's Fast models feature. Conversation titles and skill selection use it instead of
 * the model a workflow step binds, and it falls back to a recommended EIS model when unassigned.
 */
const AGENT_BUILDER_FAST_FEATURE_ID = 'agent_builder_fast';

const TIER_FEATURE_IDS: readonly string[] = [
  ALERTZERO_EFFICIENT_INFERENCE_FEATURE_ID,
  ALERTZERO_BALANCED_INFERENCE_FEATURE_ID,
  ALERTZERO_FRONTIER_INFERENCE_FEATURE_ID,
  ALERTZERO_TEMPLATE_INFERENCE_FEATURE_ID,
  AGENT_BUILDER_FAST_FEATURE_ID,
];

const PUBLIC_API_VERSION = '2023-10-31';
const INTERNAL_API_VERSION = '1';
const SETTINGS_PATH = '/internal/kibana/settings';
const MOCK_LLM_CONNECTOR_NAME = 'AlertZero perf mock LLM';
const MOCK_LLM_INFERENCE_ENDPOINT_ID = 'alertzero-perf-mock-llm';
const MOCK_LLM_MODEL_ID = 'mock-llm';
const GEN_AI_CONNECTOR_TYPE = '.gen-ai';
const INFERENCE_SETTINGS_PATH = '/internal/search_inference_endpoints/settings';
const RULES_FIND_PATH = '/api/detection_engine/rules/_find';
const RULES_BULK_ACTION_PATH = '/api/detection_engine/rules/_bulk_action';
const PREBUILT_RULES_INSTALL_PATH =
  '/internal/detection_engine/prebuilt_rules/installation/_perform';
const BULK_ACTION_CHUNK_SIZE = 100;

/** Geneve generates source events for KQL and EQL rules only, and for at most 500 of them. */
export const GENEVE_MAX_RULES = 500;
const GENEVE_RULE_FILTER = 'alert.attributes.params.type: ("query" or "eql")';

const versionHeader = (version: string): Record<string, string> => ({
  'elastic-api-version': version,
});

const statusOf = (error: unknown): number | undefined =>
  error instanceof KbnClientRequesterError ? error.status : undefined;

/** A project reports itself initialized a little before Kibana starts answering requests. */
export const waitForKibana = async ({
  kbn,
  log,
  timeoutMs = 10 * 60 * 1000,
  pollIntervalMs = 15_000,
}: {
  kbn: KibanaRequester;
  log: ToolingLog;
  timeoutMs?: number;
  pollIntervalMs?: number;
}): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const { data } = await kbn.request<{ status: { overall: { level: string } } }>({
        method: 'GET',
        path: '/api/status',
        retries: 1,
      });
      if (data.status.overall.level === 'available') return;
      log.info(`Kibana status is ${data.status.overall.level}, waiting`);
    } catch (error) {
      log.info(`Kibana is not answering yet, waiting`);
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }
  throw new Error(`Kibana was not available within ${timeoutMs / 1000}s`);
};

type SettingValue = string | boolean;

interface UiSettingsResponse {
  settings: Record<string, { userValue?: unknown; isOverridden?: boolean }>;
}

/** Writes advanced settings, skipping the ones a `uiSettings.overrides` entry pins, which refuse writes. */
const updateSettings = async (
  kbn: KibanaRequester,
  log: ToolingLog,
  changes: Record<string, SettingValue>
): Promise<void> => {
  const { data } = await kbn.request<UiSettingsResponse>({
    method: 'GET',
    path: SETTINGS_PATH,
  });
  const writable: Record<string, SettingValue> = {};
  for (const [key, value] of Object.entries(changes)) {
    const current = data.settings[key];
    if (!current?.isOverridden) {
      writable[key] = value;
    } else if (current.userValue !== value) {
      log.warning(`${key} is overridden to ${JSON.stringify(current.userValue)} by the config`);
    }
  }
  if (Object.keys(writable).length === 0) return;
  await kbn.request({ method: 'POST', path: SETTINGS_PATH, body: { changes: writable } });
};

/**
 * Rule Coverage records its decisions through Context Engine, Alert Triage refuses to run
 * unless alert analysis is on in the space, and Attack Discovery generation needs its
 * workflows setting, so all three are enabled too.
 */
export const enableAlertZeroSettings = async (
  kbn: KibanaRequester,
  log: ToolingLog
): Promise<void> => {
  log.info(
    'Enabling AlertZero, alert analysis, Attack Discovery workflows, Context Engine and token usage tracking'
  );
  await updateSettings(kbn, log, {
    [ALERTZERO_ENABLED_SETTING_ID]: true,
    [SECURITY_SOLUTION_ALERT_ANALYSIS_WORKFLOW_ENABLED]: true,
    [ATTACK_DISCOVERY_WORKFLOWS_SETTING_ID]: true,
    [CONTEXT_ENGINE_ENABLED_SETTING_ID]: true,
    [GEN_AI_SETTINGS_TOKEN_USAGE_TRACKING]: true,
  });
};

/**
 * Creates, or recreates with the current URL and key, an Elasticsearch `openai` inference endpoint
 * for the mock. Kibana takes a `chat_completion` endpoint id anywhere it takes a connector id, and
 * calls through it go via Elasticsearch, as EIS calls do. Elasticsearch must be able to reach `url`.
 */
export const createMockLlmInferenceEndpoint = async ({
  esUrl,
  auth,
  log,
  url,
  apiKey,
}: {
  esUrl: string;
  auth: AuthHeaders;
  log: ToolingLog;
  url: string;
  apiKey: string;
}): Promise<string> => {
  const endpointUrl = `${esUrl.replace(/\/$/, '')}/_inference/chat_completion/${MOCK_LLM_INFERENCE_ENDPOINT_ID}`;
  const headers = { ...auth, 'Content-Type': 'application/json' };

  const existing = await fetch(endpointUrl, { method: 'GET', headers });
  if (existing.ok) {
    log.info(
      `Recreating inference endpoint ${MOCK_LLM_INFERENCE_ENDPOINT_ID} for ${new URL(url).host}`
    );
    const deleted = await fetch(endpointUrl, { method: 'DELETE', headers });
    if (!deleted.ok) {
      throw new Error(
        `Deleting inference endpoint ${MOCK_LLM_INFERENCE_ENDPOINT_ID} failed with ${
          deleted.status
        }: ${(await deleted.text()).slice(0, 500)}`
      );
    }
  } else if (existing.status !== 404) {
    throw new Error(
      `Reading inference endpoint ${MOCK_LLM_INFERENCE_ENDPOINT_ID} failed with ${existing.status}`
    );
  } else {
    log.info(
      `Creating inference endpoint ${MOCK_LLM_INFERENCE_ENDPOINT_ID} for ${new URL(url).host}`
    );
  }

  const created = await fetch(endpointUrl, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      service: 'openai',
      service_settings: { url, api_key: apiKey, model_id: MOCK_LLM_MODEL_ID },
    }),
  });
  if (!created.ok) {
    throw new Error(
      `Creating inference endpoint ${MOCK_LLM_INFERENCE_ENDPOINT_ID} failed with ${
        created.status
      }: ${(await created.text()).slice(0, 500)}`
    );
  }
  return MOCK_LLM_INFERENCE_ENDPOINT_ID;
};

const findMockLlmConnectors = async (kbn: KibanaRequester): Promise<Array<{ id: string }>> => {
  const { data: connectors } = await kbn.request<
    Array<{ id: string; name: string; connector_type_id: string }>
  >({
    method: 'GET',
    path: '/api/actions/connectors',
  });
  return connectors.filter(
    ({ name, connector_type_id: typeId }) =>
      name === MOCK_LLM_CONNECTOR_NAME && typeId === GEN_AI_CONNECTOR_TYPE
  );
};

export const createMockLlmConnector = async ({
  kbn,
  log,
  url,
  apiKey,
}: {
  kbn: KibanaRequester;
  log: ToolingLog;
  url: string;
  apiKey: string;
}): Promise<string> => {
  const connector = {
    name: MOCK_LLM_CONNECTOR_NAME,
    config: {
      apiProvider: 'Other',
      apiUrl: url,
      defaultModel: MOCK_LLM_MODEL_ID,
      enableNativeFunctionCalling: true,
    },
    secrets: { apiKey },
  };
  const existing = (await findMockLlmConnectors(kbn))[0];
  if (existing) {
    log.info(`Pointing the existing mock LLM connector at ${new URL(url).host}`);
    await kbn.request({
      method: 'PUT',
      path: `/api/actions/connector/${existing.id}`,
      body: connector,
    });
    return existing.id;
  }
  log.info(`Creating the mock LLM connector for ${new URL(url).host}`);
  const { data } = await kbn.request<{ id: string }>({
    method: 'POST',
    path: '/api/actions/connector',
    body: { ...connector, connector_type_id: GEN_AI_CONNECTOR_TYPE },
  });
  return data.id;
};

interface InferenceSettings {
  features: Array<{ feature_id: string; endpoints: Array<{ id: string }> }>;
}

const readInferenceFeatures = async (
  kbn: KibanaRequester
): Promise<InferenceSettings['features']> => {
  try {
    const { data } = await kbn.request<{ data: InferenceSettings }>({
      method: 'GET',
      path: INFERENCE_SETTINGS_PATH,
      headers: versionHeader(INTERNAL_API_VERSION),
    });
    return data.data.features;
  } catch (error) {
    if (statusOf(error) !== 404) throw error;
    return [];
  }
};

const writeInferenceFeatures = async (
  kbn: KibanaRequester,
  features: InferenceSettings['features']
): Promise<void> => {
  await kbn.request({
    method: 'PUT',
    path: INFERENCE_SETTINGS_PATH,
    headers: versionHeader(INTERNAL_API_VERSION),
    body: { features },
  });
};

/**
 * Points every AlertZero model tier, and Agent Builder's Fast models, at one connector or
 * inference endpoint. They ignore the global default connector, so they are pinned through the
 * inference settings, as an operator would.
 */
export const pinModelTiers = async ({
  kbn,
  log,
  modelId,
}: {
  kbn: KibanaRequester;
  log: ToolingLog;
  /** A connector id or a `chat_completion` inference endpoint id. */
  modelId: string;
}): Promise<void> => {
  const existing = await readInferenceFeatures(kbn);
  log.info(`Pinning the AlertZero model tiers to ${modelId}`);
  await writeInferenceFeatures(kbn, [
    ...existing.filter(({ feature_id: featureId }) => !TIER_FEATURE_IDS.includes(featureId)),
    ...TIER_FEATURE_IDS.map((featureId) => ({
      feature_id: featureId,
      endpoints: [{ id: modelId }],
    })),
  ]);
  await updateSettings(kbn, log, { [GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR]: modelId });
};

/**
 * Undoes `pinModelTiers` for the runner's mock, so an EIS run on a stack an earlier mock run set
 * up reaches the real models. Assignments to anything else are kept.
 */
export const unpinMockModelTiers = async ({
  kbn,
  log,
}: {
  kbn: KibanaRequester;
  log: ToolingLog;
}): Promise<void> => {
  const mockIds = new Set([
    MOCK_LLM_INFERENCE_ENDPOINT_ID,
    ...(await findMockLlmConnectors(kbn)).map(({ id }) => id),
  ]);
  const existing = await readInferenceFeatures(kbn);
  const pinnedToMock = existing.filter(({ endpoints }) =>
    endpoints.some(({ id }) => mockIds.has(id))
  ).length;
  if (pinnedToMock > 0) {
    log.info(`Unpinning ${pinnedToMock} features from the mock LLM`);
    await writeInferenceFeatures(
      kbn,
      existing
        .map((feature) => ({
          ...feature,
          endpoints: feature.endpoints.filter(({ id }) => !mockIds.has(id)),
        }))
        .filter(({ endpoints }) => endpoints.length > 0)
    );
  }
  const { data } = await kbn.request<UiSettingsResponse>({ method: 'GET', path: SETTINGS_PATH });
  const defaultConnector = data.settings[GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR]?.userValue;
  if (typeof defaultConnector === 'string' && mockIds.has(defaultConnector)) {
    log.info('Resetting the default AI connector, which pointed at the mock LLM');
    await kbn.request({
      method: 'POST',
      path: SETTINGS_PATH,
      body: { changes: { [GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR]: null } },
    });
  }
};

/** Installs the prebuilt rules and enables up to `max` KQL and EQL rules for Geneve to target. */
export const enableDetectionRules = async ({
  kbn,
  log,
  max = GENEVE_MAX_RULES,
}: {
  kbn: KibanaRequester;
  log: ToolingLog;
  max?: number;
}): Promise<number> => {
  log.info('Installing prebuilt detection rules');
  await kbn.request({
    method: 'POST',
    path: PREBUILT_RULES_INSTALL_PATH,
    headers: versionHeader(INTERNAL_API_VERSION),
    body: { mode: 'ALL_RULES' },
  });

  const { data } = await kbn.request<{ data: Array<{ id: string }> }>({
    method: 'GET',
    path: RULES_FIND_PATH,
    headers: versionHeader(PUBLIC_API_VERSION),
    query: { filter: GENEVE_RULE_FILTER, per_page: max, sort_field: 'name', sort_order: 'asc' },
  });
  const ids = data.data.map(({ id }) => id);
  for (let i = 0; i < ids.length; i += BULK_ACTION_CHUNK_SIZE) {
    await kbn.request({
      method: 'POST',
      path: RULES_BULK_ACTION_PATH,
      headers: versionHeader(PUBLIC_API_VERSION),
      body: { action: 'enable', ids: ids.slice(i, i + BULK_ACTION_CHUNK_SIZE) },
    });
  }
  log.info(`Enabled ${ids.length} KQL and EQL rules`);
  return ids.length;
};

interface ServiceAccount {
  id: string;
  name: string;
  enabled: boolean;
  assumable: boolean;
}

const findServiceAccount = async (
  kbn: KibanaRequester,
  name: string
): Promise<ServiceAccount | undefined> => {
  let after: string | undefined;
  do {
    const { data } = await kbn
      .request<{ serviceAccounts: ServiceAccount[]; nextPage?: string }>({
        method: 'GET',
        path: SECURITY_SERVICE_ACCOUNT_URL,
        query: { limit: 100, ...(after ? { after } : {}) },
      })
      .catch((error: Error) => {
        if (statusOf(error) !== 404) throw error;
        throw new Error(
          'Workers need service accounts, which are off on the target: set xpack.security.serviceAccounts.enabled: true'
        );
      });
    const match = data.serviceAccounts.find((account) => account.name === name);
    if (match) return match;
    after = data.nextPage;
  } while (after);
  return undefined;
};

/** Finds or creates a Worker's service account, as the Worker settings panel does. */
const ensureWorkerServiceAccount = async (
  kbn: KibanaRequester,
  workerId: string
): Promise<string> => {
  const name = WORKER_SERVICE_ACCOUNT_NAMES[workerId];
  if (!name) throw new Error(`No service account name is known for Worker "${workerId}"`);

  const existing = await findServiceAccount(kbn, name);
  if (existing) {
    if (!existing.enabled || !existing.assumable) {
      throw new Error(`Service account "${name}" exists but is disabled or not assumable`);
    }
    return existing.id;
  }

  const roleName = getWorkerRoleName(name, { isServerless: true });
  await kbn.request({
    method: 'GET',
    path: buildSecurityRoleUrl(roleName),
    headers: versionHeader(SECURITY_ROLE_API_VERSION),
  });
  const { data } = await kbn.request<{ id: string }>({
    method: 'POST',
    path: SECURITY_SERVICE_ACCOUNT_URL,
    body: {
      name,
      description: `AlertZero perf run service account for the "${workerId}" Worker.`,
      roles: [roleName],
    },
  });
  return data.id;
};

interface ListWorkersResponse {
  workers: Array<{ id: string; enabled?: boolean; settingsRevision?: number | null }>;
}

export const enableWorkers = async ({
  kbn,
  log,
  workerIds,
  scheduleIntervals = PERF_WORKER_SCHEDULE_INTERVALS,
}: {
  kbn: KibanaRequester;
  log: ToolingLog;
  workerIds: readonly string[];
  /** Per-Worker `scheduleInterval` overrides; omit or pass `{}` to keep product defaults. */
  scheduleIntervals?: Readonly<Record<string, string>>;
}): Promise<void> => {
  for (const workerId of workerIds) {
    const serviceAccountId = await ensureWorkerServiceAccount(kbn, workerId);
    const { data } = await kbn.request<ListWorkersResponse>({
      method: 'GET',
      path: ALERTZERO_WORKERS_URL,
      headers: versionHeader(API_VERSIONS.internal.v1),
    });
    const current = data.workers.find(({ id }) => id === workerId);
    const scheduleInterval = scheduleIntervals[workerId];
    const settings: { serviceAccountId: string; scheduleInterval?: string } = {
      serviceAccountId,
      ...(scheduleInterval ? { scheduleInterval } : {}),
    };
    log.info(
      scheduleInterval
        ? `Enabling Worker ${workerId} (scheduleInterval=${scheduleInterval})`
        : `Enabling Worker ${workerId}`
    );
    await kbn.request({
      method: 'PATCH',
      path: buildWorkerUrl(workerId),
      headers: versionHeader(API_VERSIONS.internal.v1),
      body: {
        enabled: true,
        settings,
        settingsRevision: current?.settingsRevision ?? null,
      },
    });
  }
};

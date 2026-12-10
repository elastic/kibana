/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KbnClient } from '@kbn/kbn-client';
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
  GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR,
  GEN_AI_SETTINGS_TOKEN_USAGE_TRACKING,
} from '@kbn/management-settings-ids';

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

const TIER_FEATURE_IDS: readonly string[] = [
  ALERTZERO_EFFICIENT_INFERENCE_FEATURE_ID,
  ALERTZERO_BALANCED_INFERENCE_FEATURE_ID,
  ALERTZERO_FRONTIER_INFERENCE_FEATURE_ID,
  ALERTZERO_TEMPLATE_INFERENCE_FEATURE_ID,
];

const PUBLIC_API_VERSION = '2023-10-31';
const INTERNAL_API_VERSION = '1';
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
  kbn: KbnClient;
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

export const enableAlertZeroSettings = async (kbn: KbnClient, log: ToolingLog): Promise<void> => {
  log.info('Enabling AlertZero and token usage tracking');
  await kbn.request({
    method: 'POST',
    path: '/internal/kibana/settings',
    body: {
      changes: {
        [ALERTZERO_ENABLED_SETTING_ID]: true,
        [GEN_AI_SETTINGS_TOKEN_USAGE_TRACKING]: true,
      },
    },
  });
};

export const createMockLlmConnector = async ({
  kbn,
  log,
  url,
  apiKey,
}: {
  kbn: KbnClient;
  log: ToolingLog;
  url: string;
  apiKey: string;
}): Promise<string> => {
  log.info(`Creating the mock LLM connector for ${new URL(url).host}`);
  const { data } = await kbn.request<{ id: string }>({
    method: 'POST',
    path: '/api/actions/connector',
    body: {
      name: 'AlertZero perf mock LLM',
      connector_type_id: '.gen-ai',
      config: {
        apiProvider: 'Other',
        apiUrl: url,
        defaultModel: 'mock-llm',
        enableNativeFunctionCalling: true,
      },
      secrets: { apiKey },
    },
  });
  return data.id;
};

interface InferenceSettings {
  features: Array<{ feature_id: string; endpoints: Array<{ id: string }> }>;
}

/**
 * Points every AlertZero model tier at one connector. The tiers ignore the global default
 * connector, so they are pinned through the inference settings, as an operator would.
 */
export const pinModelTiers = async ({
  kbn,
  log,
  connectorId,
}: {
  kbn: KbnClient;
  log: ToolingLog;
  connectorId: string;
}): Promise<void> => {
  let existing: InferenceSettings['features'] = [];
  try {
    const { data } = await kbn.request<{ data: InferenceSettings }>({
      method: 'GET',
      path: INFERENCE_SETTINGS_PATH,
      headers: versionHeader(INTERNAL_API_VERSION),
    });
    existing = data.data.features;
  } catch (error) {
    if (statusOf(error) !== 404) throw error;
  }
  log.info(`Pinning the AlertZero model tiers to connector ${connectorId}`);
  await kbn.request({
    method: 'PUT',
    path: INFERENCE_SETTINGS_PATH,
    headers: versionHeader(INTERNAL_API_VERSION),
    body: {
      features: [
        ...existing.filter(({ feature_id: featureId }) => !TIER_FEATURE_IDS.includes(featureId)),
        ...TIER_FEATURE_IDS.map((featureId) => ({
          feature_id: featureId,
          endpoints: [{ id: connectorId }],
        })),
      ],
    },
  });
  await kbn.request({
    method: 'POST',
    path: '/internal/kibana/settings',
    body: { changes: { [GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR]: connectorId } },
  });
};

/** Installs the prebuilt rules and enables up to `max` KQL and EQL rules for Geneve to target. */
export const enableDetectionRules = async ({
  kbn,
  log,
  max = GENEVE_MAX_RULES,
}: {
  kbn: KbnClient;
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
  kbn: KbnClient,
  name: string
): Promise<ServiceAccount | undefined> => {
  let after: string | undefined;
  do {
    const { data } = await kbn.request<{ serviceAccounts: ServiceAccount[]; nextPage?: string }>({
      method: 'GET',
      path: SECURITY_SERVICE_ACCOUNT_URL,
      query: { limit: 100, ...(after ? { after } : {}) },
    });
    const match = data.serviceAccounts.find((account) => account.name === name);
    if (match) return match;
    after = data.nextPage;
  } while (after);
  return undefined;
};

/** Finds or creates a Worker's service account, as the Worker settings panel does. */
const ensureWorkerServiceAccount = async (kbn: KbnClient, workerId: string): Promise<string> => {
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
}: {
  kbn: KbnClient;
  log: ToolingLog;
  workerIds: readonly string[];
}): Promise<void> => {
  for (const workerId of workerIds) {
    const serviceAccountId = await ensureWorkerServiceAccount(kbn, workerId);
    const { data } = await kbn.request<ListWorkersResponse>({
      method: 'GET',
      path: ALERTZERO_WORKERS_URL,
      headers: versionHeader(API_VERSIONS.internal.v1),
    });
    const current = data.workers.find(({ id }) => id === workerId);
    log.info(`Enabling Worker ${workerId}`);
    await kbn.request({
      method: 'PATCH',
      path: buildWorkerUrl(workerId),
      headers: versionHeader(API_VERSIONS.internal.v1),
      body: {
        enabled: true,
        settings: { serviceAccountId },
        settingsRevision: current?.settingsRevision ?? null,
      },
    });
  }
};

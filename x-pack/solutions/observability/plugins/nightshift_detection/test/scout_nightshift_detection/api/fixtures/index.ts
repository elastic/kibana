/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ApiClientFixture,
  ApiServicesFixture,
  EsClient,
  KibanaRole,
  KibanaUrl,
  SamlAuth,
  ScoutLogger,
} from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import {
  createHttpServiceAccountsApi,
  ensureNightshiftServiceAccount,
  ensureNightshiftServiceAccountRoles,
  NIGHTSHIFT_ENABLED_FLAG,
  NIGHTSHIFT_FEATURE_ID,
  NIGHTSHIFT_MULTI_SPACE_ENABLED_FLAG,
} from '@kbn/nightshift-shared';
import type { StrategiesResponse } from '../../../../common/strategies';
import type {
  DetectionEngineEnableBody,
  DetectionEngineEnableResponse,
} from '../../../../common/service_account';

export { apiTest } from '@kbn/scout-oblt';

export const COMMON_HEADERS = {
  'kbn-xsrf': 'true',
  'x-elastic-internal-origin': 'kibana',
} as const;

export const TICK_PATH = 'internal/nightshift/detection/_tick';
export const JUDGE_CASE_REPLAY_PATH = 'internal/nightshift/detection/_judge_case_replay';
export const RECONCILE_PATH = 'internal/nightshift/detection/_reconcile';
export const HEALTH_PATH = 'internal/nightshift/detection/health';
export const RULES_PATH = 'api/alerting/v2/rules';
const STRATEGIES_PATH = 'internal/nightshift/detection/strategies';
const ENABLE_PATH = '/internal/nightshift/detection/service_account/_enable';

/** Holds `read_nightshift` and nothing that manages the engine. */
export const NIGHTSHIFT_READ_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [{ base: [], feature: { [NIGHTSHIFT_FEATURE_ID]: ['read'] }, spaces: ['*'] }],
};

/** Holds `read_nightshift` in the default space only. */
export const NIGHTSHIFT_DEFAULT_SPACE_READ_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [{ base: [], feature: { [NIGHTSHIFT_FEATURE_ID]: ['read'] }, spaces: ['default'] }],
};

/** Opens Kibana without any Nightshift privilege; the role API needs some feature, so an unrelated one. */
export const NIGHTSHIFT_NO_ACCESS_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [{ base: [], feature: { advancedSettings: ['read'] }, spaces: ['*'] }],
};

/** Reads the strategies of the default space, or of the space `spacePrefix` (`s/<id>/`) names. */
export const readStrategies = (
  apiClient: ApiClientFixture,
  cookieHeader: Record<string, string>,
  spacePrefix = ''
) =>
  apiClient.get<StrategiesResponse>(`${spacePrefix}${STRATEGIES_PATH}`, {
    headers: { ...COMMON_HEADERS, ...cookieHeader },
    responseType: 'json',
  });

export interface TickResponse {
  run_id: string;
  status: 'completed' | 'busy' | 'unavailable';
  strategies: Array<{ id: string; error?: string }>;
}

/** The workflow `_enable` installs ticks every minute and can hold the space for a moment. */
const MAX_TICK_ATTEMPTS = 5;

/** Ticks until no other run holds the space, so a tick of the engine's own workflow can't fail it. */
export const tickUntilRun = async (
  apiClient: ApiClientFixture,
  cookieHeader: Record<string, string>
) => {
  for (let attempt = 1; ; attempt++) {
    const response = await apiClient.post<TickResponse>(TICK_PATH, {
      headers: { ...COMMON_HEADERS, ...cookieHeader },
      body: {},
      responseType: 'json',
    });
    if (response.body?.status !== 'busy' || attempt === MAX_TICK_ATTEMPTS) {
      return response;
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
};

/**
 * A managed rule of a strategy that no longer exists, which any reconciliation deletes. `strategy`
 * names it, so a spec can tell its rules from the ones another spec left behind.
 */
export const createRetiredStrategyRule = async ({
  apiClient,
  headers,
  strategy = 'retired',
}: {
  apiClient: ApiClientFixture;
  headers: Record<string, string>;
  strategy?: string;
}): Promise<string> => {
  const created = await apiClient.post(RULES_PATH, {
    headers,
    responseType: 'json',
    body: {
      kind: 'signal',
      metadata: {
        name: 'Retired strategy rule',
        tags: [
          'nightshift:detection_engine:managed',
          `nightshift:detection_engine:strategy:${strategy}`,
        ],
      },
      time_field: '@timestamp',
      schedule: { every: '5m', lookback: '5m' },
      query: { base: 'FROM logs-* | STATS count = COUNT(*)' },
    },
  });
  expect(created).toHaveStatusCode(201);

  return created.body.id;
};

/** Setup needs the workflows plugin ready, which a cold start can still be working on. */
const ENABLE_TIMEOUT_MS = 120_000;
const ENABLE_RETRY_INTERVAL_MS = 5_000;

/** The HTTP status `createAdminRequester` attaches to the errors it throws. */
const getRequestStatus = (error: unknown): number | undefined =>
  typeof error === 'object' &&
  error !== null &&
  'status' in error &&
  typeof error.status === 'number'
    ? error.status
    : undefined;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The engine is gated on the nightshift.enabled flag. Overrides only work where
 * coreApp.allowDynamicConfigOverrides is set, which Scout's local configs do.
 */
export const setNightshiftEnabled = (apiServices: ApiServicesFixture, enabled: boolean | null) =>
  apiServices.core.settings({ 'feature_flags.overrides': { [NIGHTSHIFT_ENABLED_FLAG]: enabled } });

/** Lets the engine's writes run outside the default space. Overrides work locally only, not on Cloud. */
export const setNightshiftMultiSpaceEnabled = (
  apiServices: ApiServicesFixture,
  enabled: boolean | null
) =>
  apiServices.core.settings({
    'feature_flags.overrides': { [NIGHTSHIFT_MULTI_SPACE_ENABLED_FLAG]: enabled },
  });

/**
 * Requests as the deployment's admin, who holds the `manage_security` that creating an account and
 * binding a workflow to it require. Plain `fetch` with the admin's session cookie, because
 * `kbnClient` authenticates as the native superuser, which UIAM rejects on Serverless.
 */
const createAdminRequester =
  (kbnUrl: KibanaUrl, cookieHeader: Record<string, string>) =>
  async <T>(
    path: string,
    {
      method,
      query,
      body,
      version,
    }: {
      method: 'GET' | 'POST';
      query?: Record<string, string | number>;
      body?: string;
      version?: string;
    }
  ): Promise<T> => {
    const url = new URL(kbnUrl.get(path));
    Object.entries(query ?? {}).forEach(([key, value]) => url.searchParams.set(key, String(value)));
    const response = await fetch(url, {
      method,
      headers: {
        ...COMMON_HEADERS,
        ...cookieHeader,
        'content-type': 'application/json',
        ...(version ? { 'elastic-api-version': version } : {}),
      },
      ...(body ? { body } : {}),
    });
    const text = await response.text();
    if (!response.ok) {
      throw Object.assign(new Error(`[${method} ${path}] ${response.status}: ${text}`), {
        status: response.status,
      });
    }
    return (text ? JSON.parse(text) : undefined) as T;
  };

/**
 * Sets the default space up to run the detection engine: the role on stateful (Serverless gets
 * `_nightshift_detection` from elasticsearch-controller), the deployment's detection account, and
 * the space's binding and continuous detection workflow. Once for the whole suite: the account belongs to the
 * deployment, and two workers creating it at once conflict.
 */
export const setUpDetectionEngine = async ({
  kbnUrl,
  esClient,
  samlAuth,
  isServerless,
  log,
}: {
  kbnUrl: KibanaUrl;
  esClient: EsClient;
  samlAuth: SamlAuth;
  isServerless: boolean;
  log: ScoutLogger;
}): Promise<DetectionEngineEnableResponse> => {
  await ensureNightshiftServiceAccountRoles(esClient, { isServerless });
  const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
  const request = createAdminRequester(kbnUrl, cookieHeader);
  const serviceAccountId = await ensureNightshiftServiceAccount(
    createHttpServiceAccountsApi({
      request,
      getStatus: getRequestStatus,
    }),
    { kind: 'detection', isServerless }
  );

  const body: DetectionEngineEnableBody = { serviceAccountId };
  const deadline = Date.now() + ENABLE_TIMEOUT_MS;
  let last = '';
  // A loop, not a retry helper: each attempt waits on the previous one, and a cold start needs minutes.
  while (Date.now() < deadline) {
    try {
      return await request<DetectionEngineEnableResponse>(ENABLE_PATH, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    } catch (error) {
      last = String(error);
    }
    log.debug(`Detection engine setup is not ready yet, retrying. Last error ${last}`);
    await sleep(ENABLE_RETRY_INTERVAL_MS);
  }
  throw new Error(
    `The detection engine setup did not finish within ${ENABLE_TIMEOUT_MS}ms. Last error ${last}`
  );
};

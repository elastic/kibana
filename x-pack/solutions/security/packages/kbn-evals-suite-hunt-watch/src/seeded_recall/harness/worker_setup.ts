/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { KbnClientRequesterError, type KbnClient } from '@kbn/kbn-client';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  SECURITY_ROLE_API_VERSION,
  SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID,
  WORKER_SERVICE_ACCOUNT_NAMES,
  buildSecurityRoleUrl,
  getWorkerRoleName,
} from '@kbn/alertzero-common';
import { spacePath } from '../../kibana_api';
import { huntWatchSpaceId } from './space';

/**
 * Installs and enables the Continuous Threat Hunt Worker before phase E0.
 * The managed Worker ships `enabled: false`, installation is per space, and
 * enabling needs a service account (workers_service.ts: "a worker that is
 * enabled without a service account"). Without this the manual run route
 * answers 400 "Workflow is disabled".
 *
 * The service account's role is built in (an Elasticsearch reserved role on
 * stateful, a predefined role on Serverless). This harness only looks it up
 * and never creates or changes a role.
 */

export const HUNT_WORKER_ID = SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID;
export const HUNT_WORKER_ACCOUNT_NAME = WORKER_SERVICE_ACCOUNT_NAMES[HUNT_WORKER_ID];

// Worker installation is per space: every workers request goes to the suite's space.
const workersUrl = () => spacePath(huntWatchSpaceId(), '/internal/alertzero/workers');
// Global on purpose: service accounts are cluster-wide, not space-scoped.
const SERVICE_ACCOUNT_URL = '/internal/security/service_account';
const INTERNAL_HEADERS = {
  'elastic-api-version': '1',
  'x-elastic-internal-origin': 'Kibana',
  'kbn-xsrf': 'true',
};

interface ServiceAccountEntry {
  id: string;
  name: string;
  enabled: boolean;
  assumable: boolean;
}

interface WorkerEntry {
  id: string;
  enabled: boolean;
  settingsRevision: number | null;
  settings?: { serviceAccountId?: string };
  blockingReasons?: unknown[];
}

/** `KbnClientRequesterError` carries the HTTP status on `.status` (there is no `.response`). */
const isNotFound = (e: unknown): boolean =>
  e instanceof KbnClientRequesterError && e.status === 404;

export const isServerlessDeployment = async (kbnClient: KbnClient): Promise<boolean> => {
  // Global on purpose: the deployment flavour is a cluster property, not space-scoped.
  const status = await kbnClient.request<{ version?: { build_flavor?: string } }>({
    path: '/api/status',
    method: 'GET',
  });
  return status.data.version?.build_flavor === 'serverless';
};

/** Returns the built-in role name, or throws naming it when this stack lacks the role. */
const findBuiltInRole = async (kbnClient: KbnClient): Promise<string> => {
  const isServerless = await isServerlessDeployment(kbnClient);
  const roleName = getWorkerRoleName(HUNT_WORKER_ACCOUNT_NAME, { isServerless });
  const missing = () =>
    new Error(
      `[hunt-watch] built-in ${
        isServerless ? 'predefined' : 'reserved'
      } role ${roleName} is missing on this stack; the eval does not create worker roles`
    );
  let role: { metadata?: { _reserved?: unknown } };
  try {
    role = (
      await kbnClient.request<{ metadata?: { _reserved?: unknown } }>({
        // Global on purpose: the built-in role is cluster-wide, not space-scoped.
        path: buildSecurityRoleUrl(roleName),
        method: 'GET',
        headers: { 'elastic-api-version': SECURITY_ROLE_API_VERSION },
      })
    ).data;
  } catch (e) {
    throw isNotFound(e) ? missing() : e;
  }
  if (role.metadata?._reserved !== true) throw missing();
  return roleName;
};

/** What the stack looked like before setup touched it; `restoreHuntWorker` puts it back. */
export interface HuntWorkerPriorState {
  enabled: boolean;
  serviceAccountId?: string;
  /** Set when this run created the service account (and so must delete it). */
  createdServiceAccountId?: string;
}

export const ensureHuntWorkerEnabled = async (
  kbnClient: KbnClient,
  log: ToolingLog
): Promise<{ serviceAccountId: string; prior: HuntWorkerPriorState }> => {
  // 1. service account, found by name first
  const accounts: ServiceAccountEntry[] = [];
  let after: string | undefined;
  do {
    const page = await kbnClient.request<{
      serviceAccounts: ServiceAccountEntry[];
      nextPage?: string;
    }>({
      path: SERVICE_ACCOUNT_URL,
      method: 'GET',
      headers: { 'x-elastic-internal-origin': 'Kibana' },
      query: after ? { after } : {},
    });
    accounts.push(...page.data.serviceAccounts);
    after = page.data.nextPage;
  } while (after);
  const usable = accounts.find(
    (a) => a.name === HUNT_WORKER_ACCOUNT_NAME && a.enabled && a.assumable
  );
  let serviceAccountId = usable?.id;
  let createdServiceAccountId: string | undefined;
  if (!serviceAccountId) {
    const roleName = await findBuiltInRole(kbnClient);
    const created = await kbnClient.request<{ id: string }>({
      path: SERVICE_ACCOUNT_URL,
      method: 'POST',
      headers: { 'x-elastic-internal-origin': 'Kibana', 'kbn-xsrf': 'true' },
      body: {
        name: HUNT_WORKER_ACCOUNT_NAME,
        description: 'Service account for the hunt_watch eval',
        roles: [roleName],
      },
    });
    serviceAccountId = created.data.id;
    createdServiceAccountId = serviceAccountId;
  }

  // A failure past this point would leak the account this run created, and the
  // fixture never reaches its own teardown when setup throws.
  let prior: HuntWorkerPriorState | undefined;
  try {
    // 2. enable, with the current settings revision (optimistic concurrency)
    const worker = await readWorker(kbnClient);
    prior = {
      enabled: worker.enabled,
      serviceAccountId: worker.settings?.serviceAccountId,
      createdServiceAccountId,
    };
    if (!(worker.enabled && worker.settings?.serviceAccountId === serviceAccountId)) {
      await kbnClient.request({
        path: `${workersUrl()}/${encodeURIComponent(HUNT_WORKER_ID)}`,
        method: 'PATCH',
        headers: INTERNAL_HEADERS,
        body: {
          enabled: true,
          settingsRevision: worker.settingsRevision,
          settings: { serviceAccountId },
        },
      });
    }

    // 3. assert, never assume
    const after2 = await readWorker(kbnClient);
    if (!after2.enabled) {
      throw new Error(
        `[hunt-watch] hunt Worker is not enabled after setup (blockingReasons: ${JSON.stringify(
          after2.blockingReasons ?? []
        )})`
      );
    }
  } catch (e) {
    if (prior) {
      await restoreHuntWorker(kbnClient, log, prior);
    } else if (createdServiceAccountId) {
      await deleteServiceAccount(kbnClient, log, createdServiceAccountId);
    }
    throw e;
  }
  log.info(`[hunt-watch] hunt Worker enabled with service account ${serviceAccountId}`);
  return { serviceAccountId, prior };
};

/**
 * Undoes `ensureHuntWorkerEnabled`: puts the Worker back to its prior enabled
 * state and service account, then deletes the account only if this run created
 * it. Without it the Worker keeps hunting on its own schedule on a reused stack
 * and can drop a later manual sweep (its concurrency is `drop, max: 1`).
 * Every step is attempted; failures are logged, never thrown, so teardown
 * cannot mask the sweep's own error.
 */
export const restoreHuntWorker = async (
  kbnClient: KbnClient,
  log: ToolingLog,
  prior: HuntWorkerPriorState
): Promise<void> => {
  try {
    const worker = await readWorker(kbnClient);
    if (
      worker.enabled !== prior.enabled ||
      worker.settings?.serviceAccountId !== prior.serviceAccountId
    ) {
      await kbnClient.request({
        path: `${workersUrl()}/${encodeURIComponent(HUNT_WORKER_ID)}`,
        method: 'PATCH',
        headers: INTERNAL_HEADERS,
        body: {
          enabled: prior.enabled,
          settingsRevision: worker.settingsRevision,
          settings: { serviceAccountId: prior.serviceAccountId ?? null },
        },
      });
    }
  } catch (e) {
    log.warning(`[hunt-watch] could not restore the hunt Worker's prior state: ${String(e)}`);
    return; // the account may still be bound; deleting it would only fail
  }
  if (prior.createdServiceAccountId) {
    await deleteServiceAccount(kbnClient, log, prior.createdServiceAccountId);
  }
};

const deleteServiceAccount = async (
  kbnClient: KbnClient,
  log: ToolingLog,
  id: string
): Promise<void> => {
  try {
    await kbnClient.request({
      path: `${SERVICE_ACCOUNT_URL}/${encodeURIComponent(id)}`,
      method: 'DELETE',
      headers: { 'x-elastic-internal-origin': 'Kibana', 'kbn-xsrf': 'true' },
    });
  } catch (e) {
    log.warning(`[hunt-watch] could not delete service account ${id}: ${String(e)}`);
  }
};

const readWorker = async (kbnClient: KbnClient): Promise<WorkerEntry> => {
  const list = await kbnClient.request<{ workers: WorkerEntry[] }>({
    path: workersUrl(),
    method: 'GET',
    headers: INTERNAL_HEADERS,
  });
  const worker = list.data.workers.find((w) => w.id === HUNT_WORKER_ID);
  if (!worker) throw new Error(`[hunt-watch] Worker ${HUNT_WORKER_ID} is not registered`);
  return worker;
};

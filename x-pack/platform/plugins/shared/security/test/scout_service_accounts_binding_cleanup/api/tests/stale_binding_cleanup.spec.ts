/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture, EsClient } from '@kbn/scout';
import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import { ES_SERVICE_ACCOUNT_NAMESPACE } from '../../../../common/service_accounts';
import {
  deleteServiceAccounts,
  type ServiceAccountPrincipal,
} from '../../../scout_service_accounts/api/fixtures/service_account_cleanup';
import {
  type TestWorkload,
  unbindWorkloads,
  workloadPath,
} from '../../../scout_service_accounts/api/fixtures/service_account_workloads';

const SERVICE_ACCOUNT_ENDPOINT = 'internal/security/service_account';
const CLEANUP_ENDPOINT = 'internal/service_accounts_test/_binding_cleanup';
const CLEANUP_TASK_ID = 'service_account_binding_cleanup';
const TASK_MANAGER_INDEX = '.kibana_task_manager';
const HEADERS = { 'kbn-xsrf': 'true', 'x-elastic-internal-origin': 'kibana' };
/** How long to keep running the cleanup before the binding must be gone. */
const CLEANUP_TIMEOUT_MS = 60_000;
const CLEANUP_POLL_INTERVAL_MS = 1_000;
/** How long one cleanup run may take, from the request to the end of the run. */
const CLEANUP_RUN_TIMEOUT_MS = 30_000;
/**
 * Longer than the delay Task Manager adds to the first run at startup, and much shorter than the
 * config set's cleanup interval.
 */
const NEXT_RUN_MARGIN_MS = 10 * 60_000;

const unique = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const accountPath = (id: string) => `${SERVICE_ACCOUNT_ENDPOINT}/${encodeURIComponent(id)}`;

/**
 * Whether the cleanup task is idle, with no run pending. A pending run has a `runAt` at or before
 * now, and a running one keeps it. A finished run moves `runAt` a whole interval ahead.
 */
const isCleanupIdle = async (esClient: EsClient) => {
  const { _source } = await esClient.get<{ task: { status: string; runAt: string } }>(
    { index: TASK_MANAGER_INDEX, id: `task:${CLEANUP_TASK_ID}` },
    { ignore: [404] }
  );
  return (
    _source?.task.status === 'idle' &&
    Date.parse(_source.task.runAt) > Date.now() + NEXT_RUN_MARGIN_MS
  );
};

const waitForIdleCleanup = async (esClient: EsClient, timeout = CLEANUP_RUN_TIMEOUT_MS) => {
  await expect
    .poll(async () => isCleanupIdle(esClient), {
      timeout,
      intervals: [CLEANUP_POLL_INTERVAL_MS],
    })
    .toBe(true);
};

// This spec has its own config set, because it sets the cleanup's grace period to zero and other
// specs leave bindings stale on purpose. With zero grace, a run considers a binding as soon as it
// exists. The config set also sets a day-long interval, so after its first run at startup the task
// only runs when this spec asks. Every test leaves the task idle, so no run is left to remove a
// binding that the next test checks.
apiTest.describe(
  'Stale service account binding cleanup',
  { tag: ['@local-stateful-classic'] },
  () => {
    const created: ServiceAccountPrincipal[] = [];
    const boundWorkloads: TestWorkload[] = [];
    const workloadRole = `sa-cleanup-${unique()}`;
    let adminHeaders: Record<string, string>;

    const idOf = ({ namespace, name }: ServiceAccountPrincipal) => `${namespace}/${name}`;

    const createAccount = async (apiClient: ApiClientFixture) => {
      const account = { namespace: ES_SERVICE_ACCOUNT_NAMESPACE, name: `sa-cleanup-${unique()}` };
      created.push(account);
      const response = await apiClient.post(SERVICE_ACCOUNT_ENDPOINT, {
        headers: adminHeaders,
        body: { name: account.name, fullName: account.name, roles: [workloadRole] },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return account;
    };

    const bind = async (
      apiClient: ApiClientFixture,
      workloadId: string,
      account: ServiceAccountPrincipal
    ) => {
      boundWorkloads.push({ workloadId });
      const bound = await apiClient.post(workloadPath(workloadId), {
        headers: adminHeaders,
        body: { operation: 'bind', serviceAccountId: idOf(account) },
        responseType: 'json',
      });
      expect(bound).toHaveStatusCode(200);
    };

    const boundWorkloadIds = async (
      apiClient: ApiClientFixture,
      account: ServiceAccountPrincipal
    ) => {
      const response = await apiClient.get(`${accountPath(idOf(account))}/workloads`, {
        headers: adminHeaders,
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return (response.body as { workloads: Array<{ workloadId: string }> }).workloads
        .map(({ workloadId }) => workloadId)
        .sort();
    };

    /**
     * Runs the cleanup until the account's bound workloads match `expected`. Every attempt waits
     * for its run to finish, so the task is idle when this returns.
     */
    const cleanUpUntil = async (
      apiClient: ApiClientFixture,
      esClient: EsClient,
      account: ServiceAccountPrincipal,
      expected: string[]
    ) => {
      await expect
        .poll(
          async () => {
            // 409 means a run is in progress. It may have started before the binding changed, so
            // the next attempt asks for another one.
            const run = await apiClient.post(CLEANUP_ENDPOINT, { headers: adminHeaders });
            expect([204, 409]).toContain(run.statusCode);
            await waitForIdleCleanup(esClient);
            return boundWorkloadIds(apiClient, account);
          },
          { timeout: CLEANUP_TIMEOUT_MS, intervals: [CLEANUP_POLL_INTERVAL_MS] }
        )
        .toStrictEqual(expected);
    };

    apiTest.beforeAll(async ({ esClient }) => {
      apiTest.setTimeout(2 * CLEANUP_TIMEOUT_MS);
      await esClient.security.putRole({
        name: workloadRole,
        cluster: ['monitor'],
        refresh: 'wait_for',
      });
      // Task Manager can delay the first run after startup by up to 30 seconds.
      await waitForIdleCleanup(esClient, CLEANUP_TIMEOUT_MS);
    });

    apiTest.beforeEach(async ({ samlAuth }) => {
      adminHeaders = { ...(await samlAuth.asInteractiveUser('admin')).cookieHeader, ...HEADERS };
    });

    // A test that fails partway can leave a run pending.
    apiTest.afterEach(async ({ esClient }) => {
      await waitForIdleCleanup(esClient);
    });

    apiTest.afterAll(async ({ esClient, kbnClient, config }) => {
      const failures: Error[] = [];
      for (const remove of [
        async () => unbindWorkloads(kbnClient, boundWorkloads),
        async () => deleteServiceAccounts(esClient, config, created),
        async () => esClient.security.deleteRole({ name: workloadRole, refresh: 'wait_for' }),
      ]) {
        try {
          await remove();
        } catch (error) {
          failures.push(error instanceof Error ? error : new Error('Cleanup failed.'));
        }
      }
      if (failures.length) {
        throw new AggregateError(failures, 'Stale binding cleanup spec teardown failed.');
      }
    });

    apiTest(
      'removes the binding of a workload its type reports missing, and keeps the others',
      async ({ apiClient, esClient }) => {
        const account = await createAccount(apiClient);
        const gone = `missing-${unique()}`;
        const live = `job-${unique()}`;
        await bind(apiClient, gone, account);
        await bind(apiClient, live, account);
        expect(await boundWorkloadIds(apiClient, account)).toStrictEqual([live, gone].sort());

        await cleanUpUntil(apiClient, esClient, account, [live]);
      }
    );

    apiTest(
      'removes the bindings of an account that was deleted while still bound',
      async ({ apiClient, esClient }) => {
        const account = await createAccount(apiClient);
        const workloadId = `job-${unique()}`;
        await bind(apiClient, workloadId, account);

        const forced = await apiClient.delete(`${accountPath(idOf(account))}?force=true`, {
          headers: adminHeaders,
          responseType: 'json',
        });
        expect(forced).toHaveStatusCode(200);
        // Force delete leaves the binding behind on purpose. The cleanup is what removes it.
        expect(await boundWorkloadIds(apiClient, account)).toStrictEqual([workloadId]);

        await cleanUpUntil(apiClient, esClient, account, []);
      }
    );
  }
);

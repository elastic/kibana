/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { expect } from '@kbn/scout-oblt/api';
import { tags } from '@kbn/scout-oblt';
import type { ApiServicesFixture, KibanaRole } from '@kbn/scout-oblt';
import {
  NIGHTSHIFT_ENABLED_FLAG,
  NIGHTSHIFT_FEATURE_ID,
  NIGHTSHIFT_MULTI_SPACE_ENABLED_FLAG,
} from '@kbn/nightshift-shared';
import type { InvestigatorServiceAccountStatus } from '../../../../common';
import {
  apiTest,
  cancelWorkflowRuns,
  COMMON_HEADERS,
  getNightshiftServiceAccountStatus,
  SERVICE_ACCOUNT_PATH,
  startInvestigation,
  startUnresponsiveLlm,
  uniqueId,
  waitForInvestigationInProgress,
} from '../fixtures';

// Spelled out rather than imported, for the reason `service_account_setup.spec.ts` gives.
const BOUND_ENTRY_POINT_PREFIX = 'system-nightshift-investigation-bound-';
/** How long teardown waits for cancelled runs to end before the second space's setup goes. */
const DISABLE_TIMEOUT_MS = 60_000;
const DISABLE_RETRY_INTERVAL_MS = 2_000;

/** Starts investigations: the Nightshift feature, Agent Builder and workflow execute access. */
const NIGHTSHIFT_OPERATOR_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [
    {
      base: [],
      feature: {
        [NIGHTSHIFT_FEATURE_ID]: ['all'],
        agentBuilder: ['all'],
        workflowsManagement: ['all'],
        actions: ['read'],
      },
      spaces: ['*'],
    },
  ],
};

const setFlags = (apiServices: ApiServicesFixture, value: boolean | null) =>
  apiServices.core.settings({
    'feature_flags.overrides': {
      [NIGHTSHIFT_ENABLED_FLAG]: value,
      [NIGHTSHIFT_MULTI_SPACE_ENABLED_FLAG]: value,
    },
  });

/**
 * With `nightshift.multiSpace.enabled` on, a second space is set up and runs investigations next
 * to the default space, which the suite's global setup set up. Both spaces share the deployment's
 * service accounts; each gets its own bound workflows. The flag is runtime-toggleable, so it is
 * turned on here instead of in a dedicated server config set.
 */
apiTest.describe('Nightshift in a second space', { tag: tags.stateful.classic }, () => {
  // Short: the space id ends up in workflow ids.
  const spaceId = `ns-multi-${randomUUID().slice(0, 8)}`;
  let adminCookieHeader: Record<string, string>;
  let defaultSpaceStatus: InvestigatorServiceAccountStatus;
  let llm: Awaited<ReturnType<typeof startUnresponsiveLlm>> | undefined;

  apiTest.beforeAll(async ({ apiClient, apiServices, config, samlAuth }) => {
    // Overrides only work where coreApp.allowDynamicConfigOverrides is set (Scout's local configs).
    apiTest.skip(
      config.isCloud === true,
      `Cannot override '${NIGHTSHIFT_MULTI_SPACE_ENABLED_FLAG}' on Cloud deployments`
    );
    if (config.isCloud) {
      return;
    }
    await setFlags(apiServices, true);
    await apiServices.spaces.create({ id: spaceId, name: spaceId });
    ({ cookieHeader: adminCookieHeader } = await samlAuth.asInteractiveUser('admin'));
    defaultSpaceStatus = await getNightshiftServiceAccountStatus(apiClient, adminCookieHeader);
    llm = await startUnresponsiveLlm();
  });

  apiTest.afterAll(async ({ apiClient, apiServices, config, kbnClient }) => {
    if (config.isCloud) {
      return;
    }
    // Runs stay on the unresponsive LLM and hold task manager capacity the next suite needs. The
    // bound entry point started the investigation, so its run has to end too before the disable
    // can remove it.
    await cancelWorkflowRuns(kbnClient, undefined, { spaceId });
    await cancelWorkflowRuns(kbnClient, `${BOUND_ENTRY_POINT_PREFIX}${spaceId}`, { spaceId });
    // Cancelling is asynchronous, and the disable refuses while a run is still active.
    await expect
      .poll(
        async () => {
          const { statusCode, body } = await apiClient.post(
            `s/${spaceId}/${SERVICE_ACCOUNT_PATH}/_disable`,
            { headers: { ...COMMON_HEADERS, ...adminCookieHeader }, responseType: 'json' }
          );
          return statusCode === 200 && !(body as InvestigatorServiceAccountStatus).installed;
        },
        { timeout: DISABLE_TIMEOUT_MS, intervals: [DISABLE_RETRY_INTERVAL_MS] }
      )
      .toBe(true);
    await apiServices.spaces.delete(spaceId);
    llm?.close();
    // Like the other suites that toggle `nightshift.enabled`, which turn it on again before they run.
    await setFlags(apiServices, null);
  });

  apiTest(
    'sets the second space up with the accounts the default space runs as',
    async ({ apiClient }) => {
      const serviceAccountIds = Object.fromEntries(
        defaultSpaceStatus.serviceAccounts.map(({ kind, id }) => [kind, id])
      );

      const response = await apiClient.post(`s/${spaceId}/${SERVICE_ACCOUNT_PATH}/_enable`, {
        headers: { ...COMMON_HEADERS, ...adminCookieHeader },
        body: { serviceAccountIds },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      const status = response.body as InvestigatorServiceAccountStatus;
      expect(status).toMatchObject({
        installed: true,
        enabled: true,
        bound: true,
        serviceAccountId: defaultSpaceStatus.serviceAccountId,
        workflowId: `${BOUND_ENTRY_POINT_PREFIX}${spaceId}`,
      });
      expect(status.boundWorkflows.every(({ bound }) => bound)).toBe(true);
    }
  );

  apiTest('leaves the default space set up as it was', async ({ apiClient }) => {
    const status = await getNightshiftServiceAccountStatus(apiClient, adminCookieHeader);

    expect(status).toMatchObject({
      installed: true,
      enabled: true,
      bound: true,
      serviceAccountId: defaultSpaceStatus.serviceAccountId,
      workflowId: `${BOUND_ENTRY_POINT_PREFIX}default`,
    });
  });

  apiTest(
    'runs an investigation in the second space that the default space does not see',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(NIGHTSHIFT_OPERATOR_ROLE);
      const question = `Why did checkout latency rise? ${uniqueId('scout')}`;

      const response = await startInvestigation(
        apiClient,
        cookieHeader,
        { subject: { type: 'manual' }, message: question },
        { spaceId }
      );

      expect(response).toHaveStatusCode(200);
      const { investigation_id: id } = response.body as { investigation_id: string };
      const investigation = await waitForInvestigationInProgress(apiClient, cookieHeader, id, {
        spaceId,
      });
      expect(investigation).toMatchObject({
        id,
        agent_id: 'nightshift.investigation',
        in_progress: true,
      });

      const fromDefaultSpace = await apiClient.get(`internal/investigations/investigations/${id}`, {
        headers: { ...COMMON_HEADERS, ...cookieHeader, 'elastic-api-version': '1' },
        responseType: 'json',
      });
      expect(fromDefaultSpace).toHaveStatusCode(404);
    }
  );

  apiTest(
    'refuses the second space again once the flag is off, and keeps the default space',
    async ({ apiClient, apiServices, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(NIGHTSHIFT_OPERATOR_ROLE);
      await apiServices.core.settings({
        'feature_flags.overrides': { [NIGHTSHIFT_MULTI_SPACE_ENABLED_FLAG]: false },
      });

      try {
        // The server sees an override a moment later: feature flags are debounced and evaluated
        // asynchronously before the space gate gets the new value.
        let refused: Awaited<ReturnType<typeof startInvestigation>> | undefined;
        await expect
          .poll(async () => {
            refused = await startInvestigation(
              apiClient,
              cookieHeader,
              { subject: { type: 'manual' }, message: 'Investigate with the flag off' },
              { spaceId }
            );
            return refused.statusCode;
          })
          .toBe(400);
        expect(refused?.body.message).toContain('only available in the "default" space');

        const status = await getNightshiftServiceAccountStatus(apiClient, adminCookieHeader);
        expect(status.bound).toBe(true);
      } finally {
        await apiServices.core.settings({
          'feature_flags.overrides': { [NIGHTSHIFT_MULTI_SPACE_ENABLED_FLAG]: true },
        });
      }
    }
  );
});

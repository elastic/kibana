/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import { expect } from '@kbn/scout-oblt/api';
import {
  apiTest,
  mergeSyntheticsApiHeaders,
  SYNTHETICS_MONITOR_SO_TYPES,
} from '../../../common/fixtures';
import {
  addMonitor,
  deleteMonitors,
  editMonitor,
  listMonitors,
} from '../../../common/fixtures/monitors';
import {
  bulkDeleteParams,
  createParam,
  getParams,
  updateParam,
} from '../../../common/fixtures/params';
import {
  deleteAllSyntheticsPackagePolicies,
  getBrowserCompiledStream,
  getPackagePolicyForMonitor,
  getSyntheticsPackagePolicies,
} from '../../../common/fixtures/fleet';
import { tryForTime } from '../../../common/fixtures/retry';
import { browserMonitorFixture } from '../../../common/fixtures/data/browser_monitor';

const SYNTHETICS_PARAM_SO_TYPE = 'synthetics-param';
const MULTI_SPACE_SYNC_TEST_TIMEOUT_MS = 120_000;
const MULTI_SPACE_SYNC_POLL_BUDGET_MS = 90_000;

/**
 * Ported from FTR `apis/synthetics/sync_global_params_spaces.ts`
 * (`SyncGlobalParamsSpaces`) — the last FTR synthetics API spec, retired with
 * the config under #263519. The FTR suite was a 9-step, order-dependent `it`
 * chain sharing mutable state; it is collapsed here into one self-contained
 * test.
 *
 * Unique behavior preserved beyond `sync_global_params.spec.ts`: global params
 * are *space-scoped* — a param created in a non-default space syncs into that
 * space's monitor policy only — and the number of synthetics Fleet package
 * policies stays in lock-step with the number of monitors across spaces. As in
 * the sibling spec, params are asserted directly on the compiled stream rather
 * than via the brittle full golden-policy `comparePolicies` comparison.
 *
 * `@local-stateful-classic` + serverless: the FTR original was `skipCloud`.
 */
apiTest.describe(
  'SyncGlobalParamsSpaces',
  { tag: ['@local-stateful-classic', '@local-serverless-observability_complete'] },
  () => {
    let editorHeaders: Record<string, string>;
    let adminHeaders: Record<string, string>;
    let spaceId: string;
    let secondSpaceId: string;

    apiTest.beforeAll(async ({ requestAuth, apiClient, kbnClient }) => {
      const { apiKeyHeader: editorKey } = await requestAuth.getApiKey('editor');
      editorHeaders = mergeSyntheticsApiHeaders(editorKey);
      const { apiKeyHeader: adminKey } = await requestAuth.getApiKey('admin');
      adminHeaders = mergeSyntheticsApiHeaders(adminKey);

      await kbnClient.savedObjects.clean({
        types: [...SYNTHETICS_MONITOR_SO_TYPES, SYNTHETICS_PARAM_SO_TYPE],
      });
      await deleteAllSyntheticsPackagePolicies(apiClient, adminHeaders);

      spaceId = `test-space-${uuidv4()}`;
      secondSpaceId = `test-space-2-${uuidv4()}`;
      await kbnClient.spaces.create({ id: spaceId, name: `test-space-name ${uuidv4()}` });
      await kbnClient.spaces.create({
        id: secondSpaceId,
        name: `test-space-2-name ${uuidv4()}`,
      });
    });

    apiTest.afterAll(async ({ apiClient, apiServices, kbnClient }) => {
      await kbnClient.savedObjects.clean({
        types: [...SYNTHETICS_MONITOR_SO_TYPES, SYNTHETICS_PARAM_SO_TYPE],
      });
      await deleteAllSyntheticsPackagePolicies(apiClient, adminHeaders);
      await apiServices.syntheticsPrivateLocations.cleanUpPrivateLocationsAndPolicies();
      if (spaceId) {
        await kbnClient.spaces.delete(spaceId).catch(() => {});
      }
      if (secondSpaceId) {
        await kbnClient.spaces.delete(secondSpaceId).catch(() => {});
      }
    });

    apiTest(
      'syncs space-scoped params into the right monitor policy and keeps policy/monitor counts in lock-step',
      async ({ apiClient, apiServices }) => {
        // A private location shared with the test space + default, and a
        // default-only one, so the two monitors land on distinct agent policies.
        const locWithSpace = await apiServices.syntheticsPrivateLocations.addTestPrivateLocation([
          spaceId,
          'default',
        ]);
        const defaultLocation =
          await apiServices.syntheticsPrivateLocations.addTestPrivateLocation();

        // Monitor in the test space, on the shared private location.
        const spaceMonitorRes = await addMonitor(
          apiClient,
          editorHeaders,
          {
            ...browserMonitorFixture,
            name: `Space browser monitor ${uuidv4()}`,
            locations: [locWithSpace],
            spaces: [spaceId, 'default'],
          },
          { spaceId }
        );
        const spaceMonitorId = (spaceMonitorRes.body as { id: string }).id;

        // Monitor in the default space, on the default-only private location.
        const defaultMonitorRes = await addMonitor(apiClient, editorHeaders, {
          ...browserMonitorFixture,
          name: `Default browser monitor ${uuidv4()}`,
          locations: [defaultLocation],
        });
        const defaultMonitorId = (defaultMonitorRes.body as { id: string }).id;

        await tryForTime(30_000, async () => {
          const policy = await getPackagePolicyForMonitor(
            apiClient,
            adminHeaders,
            spaceMonitorId,
            locWithSpace.id,
            { spaceId }
          );
          expect(policy?.policy_id).toBe(locWithSpace.agentPolicyId);
        });

        // Params created in the test space must sync into the space monitor's policy.
        await createParam(
          apiClient,
          editorHeaders,
          { key: 'test', value: 'http://proxy.com' },
          { spaceId }
        );
        await createParam(
          apiClient,
          editorHeaders,
          { key: 'username', value: 'elastic' },
          { spaceId }
        );

        await tryForTime(60_000, async () => {
          const synced = await getPackagePolicyForMonitor(
            apiClient,
            adminHeaders,
            spaceMonitorId,
            locWithSpace.id,
            { spaceId }
          );
          expect(getBrowserCompiledStream(synced)?.params).toStrictEqual({
            test: 'http://proxy.com',
            username: 'elastic',
          });
        });

        // Deleting the space's params re-syncs and drops the compiled params.
        const spaceParams = (await getParams(apiClient, editorHeaders, { spaceId })).body as Array<{
          id: string;
        }>;
        await bulkDeleteParams(
          apiClient,
          editorHeaders,
          spaceParams.map((param) => param.id),
          { spaceId }
        );

        await tryForTime(60_000, async () => {
          const cleared = await getPackagePolicyForMonitor(
            apiClient,
            adminHeaders,
            spaceMonitorId,
            locWithSpace.id,
            { spaceId }
          );
          expect(getBrowserCompiledStream(cleared)?.params).toBeUndefined();
        });

        // One synthetics package policy per monitor, across all spaces.
        const policies = await getSyntheticsPackagePolicies(apiClient, adminHeaders);
        const allMonitors = await listMonitors(
          apiClient,
          adminHeaders,
          'page=1&perPage=2000&showFromAllSpaces=true'
        );
        expect(policies).toHaveLength((allMonitors.body as { total: number }).total);

        await deleteMonitors(apiClient, editorHeaders, [spaceMonitorId], { spaceId });
        await deleteMonitors(apiClient, editorHeaders, [defaultMonitorId]);
      }
    );

    apiTest(
      'preserves space-scoped params across multi-space monitors sharing default and distinct spaces',
      async ({ apiClient, apiServices }) => {
        apiTest.setTimeout(MULTI_SPACE_SYNC_TEST_TIMEOUT_MS);
        const deadline = Date.now() + MULTI_SPACE_SYNC_POLL_BUDGET_MS;
        const remainingMs = () => Math.max(5_000, deadline - Date.now());

        const sharedLocation = await apiServices.syntheticsPrivateLocations.addTestPrivateLocation([
          'default',
          spaceId,
          secondSpaceId,
        ]);

        // List `default` first so `namespaces[0]` is `default`, not the custom space.
        const monitorARes = await addMonitor(apiClient, editorHeaders, {
          ...browserMonitorFixture,
          name: `Multi-space monitor A ${uuidv4()}`,
          locations: [sharedLocation],
          spaces: ['default', spaceId],
        });
        const monitorAId = (monitorARes.body as { id: string }).id;

        const monitorBRes = await addMonitor(apiClient, editorHeaders, {
          ...browserMonitorFixture,
          name: `Multi-space monitor B ${uuidv4()}`,
          locations: [sharedLocation],
          spaces: ['default', secondSpaceId],
        });
        const monitorBId = (monitorBRes.body as { id: string }).id;

        const space1ParamRes = await createParam(
          apiClient,
          editorHeaders,
          { key: 'space1_secret', value: 'secret-one' },
          { spaceId }
        );
        const space1ParamId = (space1ParamRes.body as { id: string }).id;

        await createParam(
          apiClient,
          editorHeaders,
          { key: 'space2_secret', value: 'secret-two' },
          { spaceId: secondSpaceId }
        );

        // Wait for both custom-space syncs to land before creating `default_param`
        // so the subsequent poll proves the default-space sync itself preserves them.
        await tryForTime(remainingMs(), async () => {
          const policyA = await getPackagePolicyForMonitor(
            apiClient,
            adminHeaders,
            monitorAId,
            sharedLocation.id
          );
          const policyB = await getPackagePolicyForMonitor(
            apiClient,
            adminHeaders,
            monitorBId,
            sharedLocation.id
          );
          const paramsA = getBrowserCompiledStream(policyA)?.params as
            | Record<string, unknown>
            | undefined;
          const paramsB = getBrowserCompiledStream(policyB)?.params as
            | Record<string, unknown>
            | undefined;
          expect(paramsA).toMatchObject({ space1_secret: 'secret-one' });
          expect(paramsA?.space2_secret).toBeUndefined();
          expect(paramsB).toMatchObject({ space2_secret: 'secret-two' });
          expect(paramsB?.space1_secret).toBeUndefined();
        });

        // Triggering a param sync in `default` matches both monitors and must
        // preserve each monitor's space-scoped secret rather than wiping it.
        await createParam(apiClient, editorHeaders, {
          key: 'default_param',
          value: 'from-default',
        });

        await tryForTime(remainingMs(), async () => {
          const policyA = await getPackagePolicyForMonitor(
            apiClient,
            adminHeaders,
            monitorAId,
            sharedLocation.id
          );
          const policyB = await getPackagePolicyForMonitor(
            apiClient,
            adminHeaders,
            monitorBId,
            sharedLocation.id
          );
          const paramsA = getBrowserCompiledStream(policyA)?.params as
            | Record<string, unknown>
            | undefined;
          const paramsB = getBrowserCompiledStream(policyB)?.params as
            | Record<string, unknown>
            | undefined;
          expect(paramsA).toMatchObject({
            default_param: 'from-default',
            space1_secret: 'secret-one',
          });
          expect(paramsA?.space2_secret).toBeUndefined();
          expect(paramsB).toMatchObject({
            default_param: 'from-default',
            space2_secret: 'secret-two',
          });
          expect(paramsB?.space1_secret).toBeUndefined();
        });

        // Editing space1's secret must propagate to Monitor A without dropping
        // default_param or affecting Monitor B's space2_secret.
        await updateParam(
          apiClient,
          editorHeaders,
          space1ParamId,
          { value: 'secret-one-updated' },
          { spaceId }
        );

        await tryForTime(remainingMs(), async () => {
          const policyA = await getPackagePolicyForMonitor(
            apiClient,
            adminHeaders,
            monitorAId,
            sharedLocation.id
          );
          const policyB = await getPackagePolicyForMonitor(
            apiClient,
            adminHeaders,
            monitorBId,
            sharedLocation.id
          );
          const paramsA = getBrowserCompiledStream(policyA)?.params as
            | Record<string, unknown>
            | undefined;
          const paramsB = getBrowserCompiledStream(policyB)?.params as
            | Record<string, unknown>
            | undefined;
          expect(paramsA).toMatchObject({
            default_param: 'from-default',
            space1_secret: 'secret-one-updated',
          });
          expect(paramsA?.space2_secret).toBeUndefined();
          expect(paramsB).toMatchObject({
            default_param: 'from-default',
            space2_secret: 'secret-two',
          });
          expect(paramsB?.space1_secret).toBeUndefined();
        });

        // Editing Monitor A from `default` must also keep space1_secret intact;
        // assert the renamed monitor name in the same poll to confirm the edit landed.
        const updatedMonitorAName = `Multi-space monitor A updated ${uuidv4()}`;
        await editMonitor(apiClient, editorHeaders, monitorAId, {
          ...browserMonitorFixture,
          name: updatedMonitorAName,
          locations: [sharedLocation],
          spaces: ['default', spaceId],
        });

        await tryForTime(remainingMs(), async () => {
          const policyA = await getPackagePolicyForMonitor(
            apiClient,
            adminHeaders,
            monitorAId,
            sharedLocation.id
          );
          const streamA = getBrowserCompiledStream(policyA);
          const paramsA = streamA?.params as Record<string, unknown> | undefined;
          expect(streamA?.name).toBe(updatedMonitorAName);
          expect(paramsA).toMatchObject({
            default_param: 'from-default',
            space1_secret: 'secret-one-updated',
          });
          expect(paramsA?.space2_secret).toBeUndefined();
        });

        await deleteMonitors(apiClient, editorHeaders, [monitorAId, monitorBId]);
      }
    );
  }
);

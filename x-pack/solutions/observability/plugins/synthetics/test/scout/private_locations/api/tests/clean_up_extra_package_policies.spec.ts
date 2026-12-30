/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import {
  apiTest,
  mergeSyntheticsApiHeaders,
  SYNTHETICS_MONITOR_SO_TYPES,
} from '../../../common/fixtures';
import {
  saveMonitorInternal,
  testNowMonitor,
  triggerPrivateLocationCleanup,
} from '../../../common/fixtures/monitors';
import {
  createLegacyPackagePolicy,
  deleteAllSyntheticsPackagePolicies,
  deletePackagePolicyById,
  getSyntheticsPackagePolicies,
} from '../../../common/fixtures/fleet';
import { tryForTime } from '../../../common/fixtures/retry';
import { httpMonitorFixture } from '../../../common/fixtures/data/http_monitor';

/**
 * Ported from FTR
 * `x-pack/solutions/observability/test/api_integration_deployment_agnostic/apis/synthetics/clean_up_extra_package_policies.ts`.
 *
 * The FTR suite's two cumulative `it`s (create monitors, then orphan one and
 * clean up) are collapsed into a single self-contained test. Editor auth drives
 * the synthetics APIs; admin reads the Fleet package policies.
 */
apiTest.describe(
  'CleanUpExtraPackagePolicies',
  {
    tag: [...tags.local.stateful.classic, ...tags.local.serverless.observability.complete],
  },
  () => {
    let editorHeaders: Record<string, string>;
    let adminHeaders: Record<string, string>;
    // the opt-out lives on the shared clean up task, so a failed test must not leave it on
    let leftoverCleanUpDisabled = false;

    const deleteMonitorSavedObject = async (
      kbnClient: {
        savedObjects: { delete: (opts: { type: string; id: string }) => Promise<unknown> };
      },
      monitorId: string
    ) => {
      // The monitor may be stored under either monitor SO type, so try both.
      for (const type of SYNTHETICS_MONITOR_SO_TYPES) {
        try {
          await kbnClient.savedObjects.delete({ type, id: monitorId });
          return;
        } catch {
          // wrong type for this monitor — try the next
        }
      }
      throw new Error(`Could not delete monitor saved object ${monitorId}`);
    };

    apiTest.beforeAll(async ({ requestAuth, apiClient, kbnClient }) => {
      const { apiKeyHeader: editorKey } = await requestAuth.getApiKey('editor');
      editorHeaders = mergeSyntheticsApiHeaders(editorKey);
      const { apiKeyHeader: adminKey } = await requestAuth.getApiKey('admin');
      adminHeaders = mergeSyntheticsApiHeaders(adminKey);
      await kbnClient.savedObjects.clean({ types: SYNTHETICS_MONITOR_SO_TYPES });
      // guarantee a clean Fleet baseline (other suites can leave orphaned policies)
      await deleteAllSyntheticsPackagePolicies(apiClient, adminHeaders);
    });

    apiTest.afterEach(async ({ apiClient, apiServices, kbnClient }) => {
      if (leftoverCleanUpDisabled) {
        await triggerPrivateLocationCleanup(apiClient, editorHeaders);
        leftoverCleanUpDisabled = false;
      }
      await kbnClient.savedObjects.clean({ types: SYNTHETICS_MONITOR_SO_TYPES });
      await deleteAllSyntheticsPackagePolicies(apiClient, adminHeaders);
      await apiServices.syntheticsPrivateLocations.cleanUpPrivateLocationsAndPolicies();
    });

    apiTest(
      'cleans up orphaned package policies',
      async ({ apiClient, apiServices, kbnClient }) => {
        const location = await apiServices.syntheticsPrivateLocations.addTestPrivateLocation();

        const firstRes = await saveMonitorInternal(apiClient, editorHeaders, {
          ...httpMonitorFixture,
          name: `first-monitor-${uuidv4()}`,
          locations: [location],
        });
        const newMonitorId = (firstRes.body as { config_id: string }).config_id;
        expect(await getSyntheticsPackagePolicies(apiClient, adminHeaders)).toHaveLength(1);

        const secondRes = await saveMonitorInternal(apiClient, editorHeaders, {
          ...httpMonitorFixture,
          name: 'second-monitor',
          locations: [location],
        });
        const secondMonitorId = (secondRes.body as { config_id: string }).config_id;
        expect(await getSyntheticsPackagePolicies(apiClient, adminHeaders)).toHaveLength(2);

        // delete only the saved object so its package policy becomes orphaned.
        await deleteMonitorSavedObject(kbnClient, newMonitorId);

        // a test-now run on the surviving monitor creates a temporary policy
        await testNowMonitor(apiClient, editorHeaders, secondMonitorId);
        expect(await getSyntheticsPackagePolicies(apiClient, adminHeaders)).toHaveLength(3);

        const disableRes = await triggerPrivateLocationCleanup(apiClient, editorHeaders, {
          disable: true,
        });
        leftoverCleanUpDisabled = true;
        expect(disableRes.body).toStrictEqual({
          success: true,
          message: 'Daily clean up of leftover private location package policies is disabled.',
        });
        // disabling runs nothing, so the orphan is still there
        expect(await getSyntheticsPackagePolicies(apiClient, adminHeaders)).toHaveLength(3);

        // a later call without `disable` turns the daily clean up back on and runs it
        await triggerPrivateLocationCleanup(apiClient, editorHeaders);
        leftoverCleanUpDisabled = false;

        await tryForTime(30_000, async () => {
          const items = await getSyntheticsPackagePolicies(apiClient, adminHeaders);
          // 2 = surviving monitor's policy + the temporary test-now policy
          expect(items).toHaveLength(2);
          const names = items.map((item) => item.name);
          expect(names).toContain('LIGHTWEIGHT_SYNTHETICS_TEST_NOW_RUN');
          expect(
            names.filter((name) => name.includes('second-monitor-Test private location'))
          ).toHaveLength(1);
        });
      }
    );

    apiTest(
      'defers deleting leftover policies until missing monitor policies are recreated',
      async ({ apiClient, apiServices, kbnClient }) => {
        const location = await apiServices.syntheticsPrivateLocations.addTestPrivateLocation();

        const monitorRes = await saveMonitorInternal(apiClient, editorHeaders, {
          ...httpMonitorFixture,
          name: `legacy-monitor-${uuidv4()}`,
          locations: [location],
        });
        const monitorId = (monitorRes.body as { config_id: string }).config_id;
        const expectedPolicyId = `${monitorId}-${location.id}`;

        const orphanRes = await saveMonitorInternal(apiClient, editorHeaders, {
          ...httpMonitorFixture,
          name: `orphan-monitor-${uuidv4()}`,
          locations: [location],
        });
        const orphanMonitorId = (orphanRes.body as { config_id: string }).config_id;
        const orphanPolicyId = `${orphanMonitorId}-${location.id}`;

        const initialPolicies = await getSyntheticsPackagePolicies(apiClient, adminHeaders);
        const createdPolicy = initialPolicies.find((policy) => policy.id === expectedPolicyId);
        const fleetPolicyId = createdPolicy?.policy_id;
        const packageVersion = createdPolicy?.package?.version;
        expect(fleetPolicyId).toBeDefined();
        expect(packageVersion).toBeDefined();

        // Orphan the second monitor's policy so sync never touches it; only cleanup removes it.
        await deleteMonitorSavedObject(kbnClient, orphanMonitorId);

        // Replace the surviving monitor's expected policy with a legacy-format policy.
        await deletePackagePolicyById(apiClient, adminHeaders, expectedPolicyId);
        await createLegacyPackagePolicy(apiClient, adminHeaders, {
          monitorId,
          locationId: location.id,
          spaceId: 'default',
          fleetPolicyId: fleetPolicyId ?? '',
          packageVersion: packageVersion ?? '',
        });

        // First cleanup run sees the missing expected policy: it schedules per-location sync
        // and defers deleting leftover policies until the expected policy exists.
        await triggerPrivateLocationCleanup(apiClient, editorHeaders);

        await tryForTime(60_000, async () => {
          const ids = (await getSyntheticsPackagePolicies(apiClient, adminHeaders)).map(
            (policy) => policy.id
          );
          expect(ids).toContain(expectedPolicyId);
          expect(ids).toContain(orphanPolicyId);
        });

        // Once the expected policy exists, the next cleanup run removes the leftover.
        await triggerPrivateLocationCleanup(apiClient, editorHeaders);

        await tryForTime(30_000, async () => {
          const ids = (await getSyntheticsPackagePolicies(apiClient, adminHeaders)).map(
            (policy) => policy.id
          );
          expect(ids).toContain(expectedPolicyId);
          expect(ids).not.toContain(orphanPolicyId);
        });
      }
    );
  }
);

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-oblt/api';
import type { KibanaRole } from '@kbn/scout-oblt';
import {
  apiTest,
  LOCAL_PUBLIC_LOCATION,
  mergeSyntheticsApiHeaders,
} from '../../../common/fixtures';
import { inspectMonitor } from '../../../common/fixtures/monitors';
import { httpMonitorFixture } from '../../../common/fixtures/data/http_monitor';

const MINIMAL_ALL_ROLE = {
  elasticsearch: { cluster: [] },
  kibana: [{ base: [], spaces: ['default'], feature: { uptime: ['minimal_all'] } }],
} satisfies KibanaRole;

apiTest.describe(
  'inspectSyntheticsMonitor - minimal_all',
  { tag: ['@local-stateful-classic'] },
  () => {
    let minimalAllHeaders: Record<string, string>;
    let privateLocation: { id: string; label: string; agentPolicyId: string } | undefined;

    apiTest.beforeAll(async ({ samlAuth, apiServices }) => {
      // First Fleet setup + synthetics package install on a cold stack can exceed 60s.
      apiTest.setTimeout(120_000);
      const { cookieHeader } = await samlAuth.asInteractiveUser(MINIMAL_ALL_ROLE);
      minimalAllHeaders = mergeSyntheticsApiHeaders(cookieHeader);
      privateLocation = await apiServices.syntheticsPrivateLocations.addTestPrivateLocation();
    });

    apiTest.afterAll(async ({ apiServices }) => {
      if (privateLocation) {
        await apiServices.syntheticsPrivateLocations.deletePrivateLocation(privateLocation.id);
        await apiServices.fleet.agent_policies.delete(privateLocation.agentPolicyId);
      }
    });

    apiTest('inspects managed locations with redacted credentials', async ({ apiClient }) => {
      const apiResponse = await inspectMonitor(apiClient, minimalAllHeaders, {
        ...httpMonitorFixture,
        password: 'inspect-minimal-all-secret',
        locations: [LOCAL_PUBLIC_LOCATION],
      });

      expect(apiResponse.result.publicConfigs).toHaveLength(1);
      const publicConfig = apiResponse.result.publicConfigs?.[0];
      const credentialsAreRedacted =
        publicConfig?.output.api_key === '********' &&
        publicConfig?.monitors[0].streams[0].password === '********';
      expect(credentialsAreRedacted, 'Inspect must redact service and monitor credentials').toBe(
        true
      );
      expect(JSON.stringify(apiResponse)).not.toContain('inspect-minimal-all-secret');
      expect(apiResponse.result.privateConfig).toBeNull();
    });

    apiTest(
      'allows inspecting a private-location-only monitor when Elastic managed locations is disabled',
      async ({ apiClient }) => {
        if (!privateLocation) throw new Error('Private location was not created');
        const apiResponse = await inspectMonitor(apiClient, minimalAllHeaders, {
          ...httpMonitorFixture,
          locations: [
            {
              id: privateLocation.id,
              label: privateLocation.label,
              isServiceManaged: false,
            },
          ],
        });

        expect(apiResponse.result.publicConfigs).toBeNull();
        expect(apiResponse.result.privateConfig).toStrictEqual(
          expect.objectContaining({
            inputs: expect.arrayContaining([
              expect.objectContaining({
                enabled: true,
                streams: expect.arrayContaining([
                  expect.objectContaining({
                    enabled: true,
                    compiled_stream: expect.objectContaining({ 'run_from.id': privateLocation.id }),
                  }),
                ]),
              }),
            ]),
          })
        );
      }
    );
  }
);

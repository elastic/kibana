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
  KIBANA_HEADERS,
  LOCAL_PUBLIC_LOCATION,
  mergeSyntheticsApiHeaders,
} from '../../../common/fixtures';
import { enableSynthetics, inspectMonitor } from '../../../common/fixtures/monitors';
import { httpMonitorFixture } from '../../../common/fixtures/data/http_monitor';

const ELASTIC_MANAGED_LOCATIONS_DISABLED =
  "You don't have permission to use Elastic managed global locations. Please contact your Kibana administrator.";

const MINIMAL_ALL_ROLE = {
  elasticsearch: { cluster: [] },
  kibana: [{ base: [], spaces: ['default'], feature: { uptime: ['minimal_all'] } }],
} satisfies KibanaRole;

apiTest.describe(
  'inspectSyntheticsMonitor - Elastic managed locations permissions',
  { tag: ['@local-stateful-classic'] },
  () => {
    let minimalAllHeaders: Record<string, string>;
    let privateLocation: { id: string; label: string };

    apiTest.beforeAll(async ({ requestAuth, samlAuth, apiClient, apiServices }) => {
      // First Fleet setup + synthetics package install on a cold stack can exceed 60s.
      apiTest.setTimeout(120_000);
      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(MINIMAL_ALL_ROLE);
      minimalAllHeaders = mergeSyntheticsApiHeaders(apiKeyHeader);

      const { cookieHeader: adminCookie } = await samlAuth.asInteractiveUser('admin');
      await enableSynthetics(apiClient, { ...KIBANA_HEADERS, ...adminCookie });
      privateLocation = await apiServices.syntheticsPrivateLocations.getSharedPrivateLocation();
    });

    apiTest(
      'forbids inspecting a monitor with Elastic managed locations when sub-feature is disabled',
      async ({ apiClient }) => {
        const res = await apiClient.post('internal/synthetics/service/monitor/inspect', {
          headers: minimalAllHeaders,
          body: {
            ...httpMonitorFixture,
            locations: [LOCAL_PUBLIC_LOCATION],
          },
          responseType: 'json',
        });

        expect(res).toHaveStatusCode(403);
        expect((res.body as { message: string }).message).toBe(ELASTIC_MANAGED_LOCATIONS_DISABLED);
        expect(JSON.stringify(res.body)).not.toContain('publicConfigs');
        expect(JSON.stringify(res.body)).not.toContain('api_key');
      }
    );

    apiTest(
      'allows inspecting a private-location-only monitor when Elastic managed locations is disabled',
      async ({ apiClient }) => {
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
        expect(apiResponse.result.privateConfig).toBeDefined();
      }
    );
  }
);

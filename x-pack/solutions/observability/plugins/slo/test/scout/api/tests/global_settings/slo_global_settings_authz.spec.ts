/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRole } from '@kbn/scout-oblt';
import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import { GLOBAL_SETTINGS_PATH, apiTest, mergeSloApiHeaders } from '../../fixtures';

const sloAllRole = (
  spaces: string[],
  indices: KibanaRole['elasticsearch']['indices'] = []
): KibanaRole => ({
  elasticsearch: { cluster: [], indices },
  kibana: [{ base: [], feature: { slo: ['all'] }, spaces }],
});

const SLI_INDEX_DELETION = [{ names: ['.slo-observability.sli-*'], privileges: ['delete_index'] }];

const SLI_RETENTION = { enabled: false, periodDays: 365 };

// Sent by the global check only: a 403 from the route-level privilege check has another message.
const ALL_SPACES_MESSAGE = 'Global SLO settings require the SLO "All" privilege in all spaces';
const INDEX_DELETION_MESSAGE =
  'Updating global SLO settings requires the "delete_index" privilege on .slo-observability.sli-* indices';

apiTest.describe('SLO global settings API authorization', { tag: tags.stateful.classic }, () => {
  apiTest(
    'rejects a user with the SLO All privilege in a single space',
    async ({ apiClient, requestAuth }) => {
      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(
        sloAllRole(['default'], SLI_INDEX_DELETION)
      );
      const headers = mergeSloApiHeaders(apiKeyHeader);

      const getResponse = await apiClient.get(GLOBAL_SETTINGS_PATH, {
        headers,
        responseType: 'json',
      });
      expect(getResponse).toHaveStatusCode(403);
      expect(getResponse.body.message).toContain(ALL_SPACES_MESSAGE);

      const putResponse = await apiClient.put(GLOBAL_SETTINGS_PATH, {
        headers,
        body: { sliRetention: SLI_RETENTION },
        responseType: 'json',
      });
      expect(putResponse).toHaveStatusCode(403);
      expect(putResponse.body.message).toContain(ALL_SPACES_MESSAGE);
    }
  );

  apiTest(
    'rejects updates from a user without the SLI index deletion privilege',
    async ({ apiClient, requestAuth }) => {
      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(sloAllRole(['*']));
      const headers = mergeSloApiHeaders(apiKeyHeader);

      const getResponse = await apiClient.get(GLOBAL_SETTINGS_PATH, {
        headers,
        responseType: 'json',
      });
      expect(getResponse).toHaveStatusCode(200);

      const putResponse = await apiClient.put(GLOBAL_SETTINGS_PATH, {
        headers,
        body: { sliRetention: SLI_RETENTION },
        responseType: 'json',
      });
      expect(putResponse).toHaveStatusCode(403);
      expect(putResponse.body.message).toContain(INDEX_DELETION_MESSAGE);
    }
  );

  apiTest(
    'allows a user without the SLI index deletion privilege to update the SLI index rounding',
    async ({ apiClient, requestAuth }) => {
      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(sloAllRole(['*']));
      const headers = mergeSloApiHeaders(apiKeyHeader);

      const getResponse = await apiClient.get(GLOBAL_SETTINGS_PATH, {
        headers,
        responseType: 'json',
      });
      expect(getResponse).toHaveStatusCode(200);

      // Saving the rounding just read keeps the rounding in effect; it only stamps a new updatedAt
      // (and stores `automatic` when nothing was saved).
      const { rounding } = getResponse.body.sliIndexRounding;
      const putResponse = await apiClient.put(GLOBAL_SETTINGS_PATH, {
        headers,
        body: { sliIndexRounding: { rounding } },
        responseType: 'json',
      });
      expect(putResponse).toHaveStatusCode(200);
    }
  );

  apiTest(
    'allows a user with the SLO All privilege in all spaces and the SLI index deletion privilege',
    async ({ apiClient, requestAuth }) => {
      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(
        sloAllRole(['*'], SLI_INDEX_DELETION)
      );
      const headers = mergeSloApiHeaders(apiKeyHeader);

      const getResponse = await apiClient.get(GLOBAL_SETTINGS_PATH, {
        headers,
        responseType: 'json',
      });
      expect(getResponse).toHaveStatusCode(200);

      // Saving the values just read leaves the deployment-wide settings unchanged.
      const { enabled, periodDays } = getResponse.body.sliRetention;
      const putResponse = await apiClient.put(GLOBAL_SETTINGS_PATH, {
        headers,
        body: { sliRetention: { enabled, periodDays } },
        responseType: 'json',
      });
      expect(putResponse).toHaveStatusCode(200);
    }
  );
});

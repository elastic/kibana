/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import type {
  RemoteClustersSettings,
  RemoteClustersSettingsResponse,
  RemoteClustersStatusResponse,
} from '../../../../common/indices';
import { testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';

const { COMMON_HEADERS, createRole } = testData;

const SETTINGS_PATH = 'internal/digital_experience/settings';
const CLUSTERS_PATH = `${SETTINGS_PATH}/clusters`;

/** Reads the settings, and nothing else, as it is the `read` privilege that is checked here. */
const READ_ROLE = createRole({ digital_experience: ['read'] });
/** Changes them as well. Not the superuser, whose requests no privilege of the feature gates. */
const ALL_ROLE = createRole({ digital_experience: ['all'] });

const NONE: RemoteClustersSettings = { useAllRemoteClusters: false, selectedRemoteClusters: [] };

apiTest.describe(
  'Digital Experience remote clusters settings',
  { tag: DIGITAL_EXPERIENCE_TAGS },
  () => {
    // The routes answer only while the app is enabled.
    apiTest.beforeAll(async ({ apiServices }) => {
      await apiServices.core.settings(FLAG_ON_OVERRIDE);
    });

    apiTest.afterAll(async ({ apiClient, requestAuth, apiServices }) => {
      // Back to this cluster alone, whatever a failed test left saved.
      const { apiKeyHeader } = await requestAuth.getApiKeyForAdmin();
      await apiClient.put(SETTINGS_PATH, {
        headers: { ...COMMON_HEADERS, ...apiKeyHeader },
        body: NONE,
      });
      await apiServices.core.settings(FLAG_RESET_OVERRIDE);
    });

    apiTest(
      'searches no remote cluster until someone selects some, and lists those to choose from',
      async ({ apiClient, requestAuth }) => {
        const admin = await requestAuth.getApiKeyForAdmin();
        await apiClient.put(SETTINGS_PATH, {
          headers: { ...COMMON_HEADERS, ...admin.apiKeyHeader },
          body: NONE,
        });

        const response = await apiClient.get(SETTINGS_PATH, {
          headers: { ...COMMON_HEADERS, ...admin.apiKeyHeader },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(200);
        const body = response.body as RemoteClustersSettingsResponse;
        expect(body.settings).toStrictEqual(NONE);
        expect(Array.isArray(body.remoteClusters)).toBe(true);
        expect(body.isCrossProjectSearch).toBe(false);
      }
    );

    apiTest('rejects a cluster name that is a wildcard', async ({ apiClient, requestAuth }) => {
      const admin = await requestAuth.getApiKeyForAdmin();
      const headers = { ...COMMON_HEADERS, ...admin.apiKeyHeader };

      const saved = await apiClient.put(SETTINGS_PATH, {
        headers,
        body: { useAllRemoteClusters: false, selectedRemoteClusters: ['us-*'] },
        responseType: 'json',
      });

      expect(saved).toHaveStatusCode(400);
    });

    apiTest(
      'saves the selection, each cluster once, and reads it back',
      async ({ apiClient, requestAuth }) => {
        const admin = await requestAuth.getApiKeyForAdmin();
        const headers = { ...COMMON_HEADERS, ...admin.apiKeyHeader };

        const saved = await apiClient.put(SETTINGS_PATH, {
          headers,
          body: {
            useAllRemoteClusters: false,
            selectedRemoteClusters: ['eu-west', 'eu-west', 'us-east'],
          },
          responseType: 'json',
        });
        expect(saved).toHaveStatusCode(200);
        expect((saved.body as RemoteClustersSettingsResponse).settings).toStrictEqual({
          useAllRemoteClusters: false,
          selectedRemoteClusters: ['eu-west', 'us-east'],
        });

        const read = await apiClient.get(SETTINGS_PATH, { headers, responseType: 'json' });
        expect((read.body as RemoteClustersSettingsResponse).settings).toStrictEqual({
          useAllRemoteClusters: false,
          selectedRemoteClusters: ['eu-west', 'us-east'],
        });
      }
    );

    apiTest(
      'lets the read privilege read the settings, and refuses it changing them',
      async ({ apiClient, requestAuth }) => {
        const reader = await requestAuth.getApiKeyForCustomRole(READ_ROLE);
        const headers = { ...COMMON_HEADERS, ...reader.apiKeyHeader };

        const read = await apiClient.get(SETTINGS_PATH, { headers, responseType: 'json' });
        const save = await apiClient.put(SETTINGS_PATH, {
          headers,
          body: { useAllRemoteClusters: true, selectedRemoteClusters: [] },
          responseType: 'json',
        });

        expect(read).toHaveStatusCode(200);
        expect(save).toHaveStatusCode(403);
      }
    );

    apiTest('lets the all privilege change the settings', async ({ apiClient, requestAuth }) => {
      const manager = await requestAuth.getApiKeyForCustomRole(ALL_ROLE);

      const save = await apiClient.put(SETTINGS_PATH, {
        headers: { ...COMMON_HEADERS, ...manager.apiKeyHeader },
        body: { useAllRemoteClusters: true, selectedRemoteClusters: [] },
        responseType: 'json',
      });

      expect(save).toHaveStatusCode(200);
      expect((save.body as RemoteClustersSettingsResponse).settings.useAllRemoteClusters).toBe(
        true
      );
    });

    apiTest(
      'refuses a selection that is too long or has an empty name',
      async ({ apiClient, requestAuth }) => {
        const admin = await requestAuth.getApiKeyForAdmin();
        const headers = { ...COMMON_HEADERS, ...admin.apiKeyHeader };

        const empty = await apiClient.put(SETTINGS_PATH, {
          headers,
          body: { useAllRemoteClusters: false, selectedRemoteClusters: [''] },
          responseType: 'json',
        });
        const tooMany = await apiClient.put(SETTINGS_PATH, {
          headers,
          body: {
            useAllRemoteClusters: false,
            selectedRemoteClusters: Array.from({ length: 101 }, (_, index) => `cluster-${index}`),
          },
          responseType: 'json',
        });

        expect(empty).toHaveStatusCode(400);
        expect(tooMany).toHaveStatusCode(400);
      }
    );

    apiTest(
      'probes no cluster while none is selected, and names a selected one that does not exist',
      async ({ apiClient, requestAuth }) => {
        const admin = await requestAuth.getApiKeyForAdmin();
        const headers = { ...COMMON_HEADERS, ...admin.apiKeyHeader };

        await apiClient.put(SETTINGS_PATH, { headers, body: NONE });
        const none = await apiClient.get(CLUSTERS_PATH, { headers, responseType: 'json' });
        expect((none.body as RemoteClustersStatusResponse).clusters).toStrictEqual([]);

        await apiClient.put(SETTINGS_PATH, {
          headers,
          body: { useAllRemoteClusters: false, selectedRemoteClusters: ['no-such-cluster'] },
        });
        const gone = await apiClient.get(CLUSTERS_PATH, { headers, responseType: 'json' });
        expect(gone).toHaveStatusCode(200);
        // The views leave it out of what they search, so a removed cluster can't fail them.
        expect((gone.body as RemoteClustersStatusResponse).clusters).toStrictEqual([
          {
            name: 'no-such-cluster',
            isConnected: false,
            problem: 'removed',
            hasSessionSummaries: false,
          },
        ]);
      }
    );

    apiTest(
      'keeps the views answering with a selected cluster that does not exist',
      async ({ apiClient, requestAuth }) => {
        const admin = await requestAuth.getApiKeyForAdmin();
        const headers = { ...COMMON_HEADERS, ...admin.apiKeyHeader };
        await apiClient.put(SETTINGS_PATH, {
          headers,
          body: { useAllRemoteClusters: false, selectedRemoteClusters: ['no-such-cluster'] },
        });

        // An alias this cluster does not have would fail the whole search if it were searched.
        const applications = await apiClient.get(
          'internal/digital_experience/applications?start=2026-01-01T00:00:00.000Z&end=2026-01-02T00:00:00.000Z&timeZone=UTC',
          { headers }
        );

        expect(applications).toHaveStatusCode(200);
      }
    );
  }
);

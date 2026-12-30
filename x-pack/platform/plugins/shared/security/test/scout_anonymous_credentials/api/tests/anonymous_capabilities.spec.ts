/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture, ScoutTestConfig } from '@kbn/scout';
import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import {
  createAnonymousUser,
  deleteAnonymousUser,
  INTERNAL_ORIGIN_HEADER,
} from '../fixtures/anonymous_helpers';

const ANONYMOUS_ROLE = 'anonymous_role';
const CAPABILITY_FEATURES = ['discover_v2', 'dashboard_v2', 'visualize_v2', 'maps_v2'];

// The capabilities that each feature reports, with every flag off except `show`.
const dashboard = (show: boolean) => ({
  createNew: false,
  createShortUrl: false,
  downloadCsv: false,
  generateScreenshot: false,
  show,
  showWriteControls: false,
  storeSearchSession: false,
});
const discover = (show: boolean) => ({
  createShortUrl: false,
  generateCsv: false,
  save: false,
  show,
  storeSearchSession: false,
});
const maps = (show: boolean) => ({ save: false, show });
const visualize = (show: boolean) => ({
  createShortUrl: false,
  delete: false,
  generateScreenshot: false,
  save: false,
  show,
});

const expectedCapabilities = (visible: {
  dashboard?: boolean;
  discover?: boolean;
  maps?: boolean;
  visualize?: boolean;
}) => ({
  dashboard_v2: dashboard(visible.dashboard ?? false),
  discover_v2: discover(visible.discover ?? false),
  maps_v2: maps(visible.maps ?? false),
  visualize_v2: visualize(visible.visualize ?? false),
});

async function getAnonymousCapabilities(
  apiClient: ApiClientFixture,
  config: ScoutTestConfig,
  spaceId?: string
) {
  const credentials = Buffer.from(`${config.auth.username}:${config.auth.password}`).toString(
    'base64'
  );
  const response = await apiClient.get(
    `${spaceId ? `/s/${spaceId}` : ''}/internal/security/anonymous_access/capabilities`,
    {
      headers: { ...INTERNAL_ORIGIN_HEADER, Authorization: `Basic ${credentials}` },
      responseType: 'json',
    }
  );
  expect(response).toHaveStatusCode(200);

  return Object.fromEntries(
    Object.entries(response.body).filter(([key]) => CAPABILITY_FEATURES.includes(key))
  );
}

// The three tests are three states of the same global `anonymous_user`, so each one sets its own state
// up, and the suite removes the user and the role when it finishes.
apiTest.describe('Anonymous capabilities', { tag: ['@local-stateful-classic'] }, () => {
  apiTest.beforeAll(async ({ kbnClient }) => {
    await kbnClient.spaces.create({
      id: 'space-a',
      name: 'space-a',
      disabledFeatures: ['discover_v2', 'visualize_v2'],
    });
    await kbnClient.spaces.create({
      id: 'space-b',
      name: 'space-b',
      disabledFeatures: ['dashboard_v2', 'maps_v2'],
    });
  });

  apiTest.afterAll(async ({ kbnClient, esClient }) => {
    await deleteAnonymousUser(esClient);
    await esClient.security.deleteRole({ name: ANONYMOUS_ROLE }, { ignore: [404] });
    await kbnClient.spaces.delete('space-a');
    await kbnClient.spaces.delete('space-b');
  });

  apiTest(
    'without anonymous service account: all capabilities are disabled',
    async ({ apiClient, config, esClient }) => {
      await deleteAnonymousUser(esClient);

      expect(await getAnonymousCapabilities(apiClient, config)).toStrictEqual(
        expectedCapabilities({})
      );
      expect(await getAnonymousCapabilities(apiClient, config, 'space-a')).toStrictEqual(
        expectedCapabilities({})
      );
      expect(await getAnonymousCapabilities(apiClient, config, 'space-b')).toStrictEqual(
        expectedCapabilities({})
      );
    }
  );

  apiTest(
    'with anonymous service account without roles: all capabilities are disabled',
    async ({ apiClient, config, esClient }) => {
      await createAnonymousUser(esClient, []);

      expect(await getAnonymousCapabilities(apiClient, config)).toStrictEqual(
        expectedCapabilities({})
      );
      expect(await getAnonymousCapabilities(apiClient, config, 'space-a')).toStrictEqual(
        expectedCapabilities({})
      );
      expect(await getAnonymousCapabilities(apiClient, config, 'space-b')).toStrictEqual(
        expectedCapabilities({})
      );
    }
  );

  apiTest(
    'with properly configured anonymous service account: capabilities are properly defined',
    async ({ apiClient, config, esClient, kbnClient }) => {
      await kbnClient.request({
        method: 'PUT',
        path: `/api/security/role/${ANONYMOUS_ROLE}`,
        body: {
          elasticsearch: { cluster: [], indices: [], run_as: [] },
          kibana: [
            { spaces: ['default'], base: ['read'], feature: {} },
            { spaces: ['space-a'], base: [], feature: { discover: ['read'], maps: ['read'] } },
            {
              spaces: ['space-b'],
              base: [],
              feature: { dashboard: ['read'], visualize: ['read'] },
            },
          ],
        },
      });
      await createAnonymousUser(esClient, [ANONYMOUS_ROLE]);

      // Discover, dashboards, visualizations and maps should be available in read-only mode.
      expect(await getAnonymousCapabilities(apiClient, config)).toStrictEqual(
        expectedCapabilities({ dashboard: true, discover: true, maps: true, visualize: true })
      );

      // Only maps should be available in read-only mode, the rest should be disabled.
      expect(await getAnonymousCapabilities(apiClient, config, 'space-a')).toStrictEqual(
        expectedCapabilities({ maps: true })
      );

      // Only visualizations should be available in read-only mode, the rest should be disabled.
      expect(await getAnonymousCapabilities(apiClient, config, 'space-b')).toStrictEqual(
        expectedCapabilities({ visualize: true })
      );
    }
  );
});

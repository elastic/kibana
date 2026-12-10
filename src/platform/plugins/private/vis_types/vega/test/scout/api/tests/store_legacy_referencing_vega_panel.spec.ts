/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ApiClientFixture, RoleApiCredentials } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { apiTest } from '../fixtures';

const DASHBOARD_API_PATH = 'api/dashboards';
const DASHBOARD_HEADERS = {
  'kbn-xsrf': 'some-xsrf-token',
  'elastic-api-version': '2023-10-31',
  'Content-Type': 'application/json',
} as const;

const DASHBOARD_APP_API_PATH = 'internal/dashboards/app';
const DASHBOARD_APP_HEADERS = {
  'kbn-xsrf': 'some-xsrf-token',
  'x-elastic-internal-origin': 'kibana',
  'elastic-api-version': '1',
  'Content-Type': 'application/json',
} as const;

const DASHBOARD_ID = 'legacy-referencing-vega-dashboard';
const LEGACY_VIS_ID = 'legacy-vega-visualization';

const grid = { x: 0, y: 0, w: 24, h: 15 };
const panelSettings = {
  title: 'Panel title',
  description: 'Panel description',
  hide_title: true,
  time_range: { from: 'now-7d', to: 'now' },
  drilldowns: [
    {
      type: 'url_drilldown',
      label: 'Open the docs',
      trigger: 'on_click_value',
      url: 'https://www.elastic.co',
      encode_url: true,
      open_in_new_tab: false,
    },
  ],
};
const legacyUiState = { vis: { legendOpen: false } };

const dashboardWithLegacyReferencingVegaPanel = {
  title: 'Legacy-referencing Vega dashboard',
  panels: [
    {
      type: 'vega',
      id: 'legacy-referencing-panel',
      grid,
      config: { ...panelSettings, legacy_ref_id: LEGACY_VIS_ID, legacy_ui_state: legacyUiState },
    },
  ],
};

const LEGACY_VIS_PANEL = {
  type: 'legacy_vis',
  id: 'legacy-referencing-panel',
  grid,
  config: { ...panelSettings, savedObjectId: LEGACY_VIS_ID, uiState: legacyUiState },
};

const putThroughDashboardApp = (apiClient: ApiClientFixture, credentials: RoleApiCredentials) =>
  apiClient.put(`${DASHBOARD_APP_API_PATH}/${DASHBOARD_ID}`, {
    headers: { ...DASHBOARD_APP_HEADERS, ...credentials.apiKeyHeader },
    body: dashboardWithLegacyReferencingVegaPanel,
    responseType: 'json',
  });

// Reads the stored panels in API form. The public read drops `legacy_vis` panels, which have no
// schema, so this reads through the Dashboard app route.
const readStoredPanels = async (
  apiClient: ApiClientFixture,
  credentials: RoleApiCredentials,
  id: string = DASHBOARD_ID
) => {
  const response = await apiClient.get(`${DASHBOARD_APP_API_PATH}/${id}`, {
    headers: { ...DASHBOARD_APP_HEADERS, ...credentials.apiKeyHeader },
    responseType: 'json',
  });
  expect(response).toHaveStatusCode(200);
  return response.body.data.panels;
};

apiTest.describe(
  'dashboards - store a legacy-referencing Vega panel',
  { tag: '@local-stateful-classic' },
  () => {
    let editorCredentials: RoleApiCredentials;

    apiTest.beforeAll(async ({ requestAuth }) => {
      editorCredentials = await requestAuth.getApiKeyForPrivilegedUser();
    });

    apiTest.beforeEach(async ({ kbnClient }) => {
      await kbnClient.savedObjects.create({
        type: 'dashboard',
        id: DASHBOARD_ID,
        overwrite: true,
        attributes: { title: 'Legacy-referencing Vega dashboard', panelsJSON: '[]' },
      });
    });

    apiTest.afterAll(async ({ apiServices, kbnClient }) => {
      await kbnClient.savedObjects.clean({ types: ['dashboard'] });
      await apiServices.core.settings({
        'feature_flags.overrides': { 'vega.legacyPanelReplacement': null },
      });
    });

    apiTest(
      'should store it as the by-reference legacy Vega panel with the flag off',
      async ({ apiClient }) => {
        const response = await putThroughDashboardApp(apiClient, editorCredentials);

        expect(response).toHaveStatusCode(200);
        expect(await readStoredPanels(apiClient, editorCredentials)).toStrictEqual([
          LEGACY_VIS_PANEL,
        ]);
      }
    );

    apiTest(
      'should store it as the by-reference legacy Vega panel when creating a dashboard',
      async ({ apiClient }) => {
        const response = await apiClient.post(DASHBOARD_APP_API_PATH, {
          headers: { ...DASHBOARD_APP_HEADERS, ...editorCredentials.apiKeyHeader },
          body: dashboardWithLegacyReferencingVegaPanel,
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(201);
        expect(
          await readStoredPanels(apiClient, editorCredentials, response.body.id)
        ).toStrictEqual([LEGACY_VIS_PANEL]);
      }
    );

    // Flipping the feature flag at runtime needs `coreApp.allowDynamicConfigOverrides`, which only local
    // Scout servers enable.
    apiTest(
      'should store it as the by-reference legacy Vega panel with the flag on',
      async ({ apiClient, apiServices }) => {
        await apiServices.core.settings({
          'feature_flags.overrides': { 'vega.legacyPanelReplacement': true },
        });
        const response = await putThroughDashboardApp(apiClient, editorCredentials);
        expect(response).toHaveStatusCode(200);

        // Read with the flag off, so the Dashboard app read returns the panel as it is stored.
        await apiServices.core.settings({
          'feature_flags.overrides': { 'vega.legacyPanelReplacement': null },
        });
        expect(await readStoredPanels(apiClient, editorCredentials)).toStrictEqual([
          LEGACY_VIS_PANEL,
        ]);
      }
    );

    apiTest('should reject it through the public dashboard route', async ({ apiClient }) => {
      const response = await apiClient.put(`${DASHBOARD_API_PATH}/${DASHBOARD_ID}`, {
        headers: { ...DASHBOARD_HEADERS, ...editorCredentials.apiKeyHeader },
        body: dashboardWithLegacyReferencingVegaPanel,
        responseType: 'json',
      });

      // The public route validates the panel against the `vega` schema, which has no
      // `legacy_ref_id`, so the panel has neither a spec nor a library item.
      expect(response).toHaveStatusCode(400);
      expect(await readStoredPanels(apiClient, editorCredentials)).toStrictEqual([]);
    });
  }
);

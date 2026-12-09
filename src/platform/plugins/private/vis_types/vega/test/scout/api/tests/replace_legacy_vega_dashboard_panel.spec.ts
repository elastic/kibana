/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RoleApiCredentials } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { VEGA_MAX_SPEC_LENGTH } from '@kbn/vega-constants';
import type { SerializedVis } from '@kbn/visualizations-plugin/common';
import { apiTest } from '../fixtures';

const DASHBOARD_API_PATH = 'api/dashboards';
const DASHBOARD_HEADERS = {
  'kbn-xsrf': 'some-xsrf-token',
  'elastic-api-version': '2023-10-31',
  'Content-Type': 'application/json',
} as const;

const DASHBOARD_APP_API_PATH = 'internal/dashboards/app';
const DASHBOARD_APP_HEADERS = {
  'x-elastic-internal-origin': 'kibana',
  'elastic-api-version': '1',
} as const;

const DASHBOARD_ID = 'vega-over-limit-dashboard';
const overLimitSpec = `// ${'x'.repeat(VEGA_MAX_SPEC_LENGTH)}`;

const grid = { x: 0, y: 0, w: 24, h: 15 };

const overLimitSavedVis: SerializedVis = {
  title: 'Over-limit Vega',
  description: '',
  type: 'vega',
  params: { spec: overLimitSpec },
  uiState: {},
  data: { aggs: [], searchSource: {} },
};

const legacyVegaPanel = {
  type: 'visualization',
  panelIndex: 'over-limit-panel',
  gridData: { ...grid, i: 'over-limit-panel' },
  embeddableConfig: { savedVis: overLimitSavedVis },
};

// Flipping the feature flag at runtime needs `coreApp.allowDynamicConfigOverrides`, which only local
// Scout servers enable.
apiTest.describe(
  'dashboards - legacy panel replacement for an over-limit by-value Vega panel',
  { tag: '@local-stateful-classic' },
  () => {
    let editorCredentials: RoleApiCredentials;

    apiTest.beforeAll(async ({ apiServices, requestAuth, kbnClient }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': { 'vega.legacyPanelReplacement': true },
      });
      editorCredentials = await requestAuth.getApiKeyForPrivilegedUser();

      await kbnClient.savedObjects.create({
        type: 'dashboard',
        id: DASHBOARD_ID,
        overwrite: true,
        attributes: {
          title: 'Over-limit Vega dashboard',
          panelsJSON: JSON.stringify([legacyVegaPanel]),
          optionsJSON: '{}',
          timeRestore: false,
          kibanaSavedObjectMeta: { searchSourceJSON: '{}' },
        },
      });
    });

    apiTest.afterAll(async ({ apiServices, kbnClient }) => {
      await kbnClient.savedObjects.clean({ types: ['dashboard'] });
      await apiServices.core.settings({
        'feature_flags.overrides': { 'vega.legacyPanelReplacement': null },
      });
    });

    // The dashboard validates each replacement on read and drops a panel that fails, so an over-limit
    // by-value panel stays legacy rather than being lost. The public route drops every `legacy_vis`
    // panel, so this reads through the Dashboard app route.
    apiTest(
      'should keep an over-limit by-value Vega panel legacy on read',
      async ({ apiClient }) => {
        const response = await apiClient.get(`${DASHBOARD_APP_API_PATH}/${DASHBOARD_ID}`, {
          headers: { ...DASHBOARD_APP_HEADERS, ...editorCredentials.apiKeyHeader },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(200);
        expect(response.body.warnings).toBeUndefined();
        expect(response.body.data.panels).toHaveLength(1);
        expect(response.body.data.panels[0]).toMatchObject({
          type: 'legacy_vis',
          id: 'over-limit-panel',
          config: { savedVis: { type: 'vega', params: { spec: overLimitSpec } } },
        });
      }
    );

    apiTest(
      'should fail to save a dashboard with an over-limit by-value Vega panel',
      async ({ apiClient }) => {
        const response = await apiClient.put(`${DASHBOARD_API_PATH}/${DASHBOARD_ID}`, {
          headers: { ...DASHBOARD_HEADERS, ...editorCredentials.apiKeyHeader },
          body: {
            title: 'Over-limit Vega dashboard',
            panels: [
              { type: 'vega', grid, config: { spec: { format: 'hjson', value: overLimitSpec } } },
            ],
          },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(400);
        expect(response.body.message).toContain('Too big: expected string to have <=1000000');
      }
    );
  }
);

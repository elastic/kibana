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
import { VEGA_MAX_SPEC_LENGTH } from '@kbn/vega-constants';
import {
  apiTest,
  LEGACY_PANEL_REPLACEMENT_API_PATH,
  LEGACY_PANEL_REPLACEMENT_HEADERS,
} from '../fixtures';

const createLegacyVisualization = (visState: Record<string, unknown>) => ({
  type: 'visualization',
  overwrite: false,
  attributes: {
    title: 'Legacy visualization',
    visState: JSON.stringify({ title: 'Legacy visualization', aggs: [], ...visState }),
    uiStateJSON: '{}',
    version: 1,
    kibanaSavedObjectMeta: { searchSourceJSON: '{}' },
  },
  references: [] as Array<{ name: string; type: string; id: string }>,
});

const panelSettings = {
  title: 'Panel title',
  hide_title: true,
  time_range: { from: 'now-7d', to: 'now' },
  drilldowns: [
    {
      label: 'Go to discover',
      trigger: 'on_apply_filter',
      type: 'discover_drilldown',
      use_filters: true,
      use_time_range: true,
    },
  ],
};

// Flipping the feature flag at runtime needs `coreApp.allowDynamicConfigOverrides`, which only local
// Scout servers enable.
apiTest.describe(
  'visualizations - legacy panel replacement for Vega',
  { tag: '@local-stateful-classic' },
  () => {
    let viewerCredentials: RoleApiCredentials;
    let vegaId: string;
    let overLimitId: string;
    let notVegaId: string;

    apiTest.beforeAll(async ({ apiServices, requestAuth, kbnClient }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': { 'vega.legacyPanelReplacement': true },
      });
      viewerCredentials = await requestAuth.getApiKeyForViewer();

      ({ id: vegaId } = await kbnClient.savedObjects.create(
        createLegacyVisualization({ type: 'vega', params: { spec: '{ mark: bar }' } })
      ));
      ({ id: overLimitId } = await kbnClient.savedObjects.create(
        createLegacyVisualization({
          type: 'vega',
          params: { spec: `// ${'x'.repeat(VEGA_MAX_SPEC_LENGTH)}` },
        })
      ));
      ({ id: notVegaId } = await kbnClient.savedObjects.create(
        createLegacyVisualization({ type: 'markdown', params: { markdown: '# Hi' } })
      ));
    });

    apiTest.afterAll(async ({ apiServices, kbnClient }) => {
      await kbnClient.savedObjects.clean({ types: ['visualization'] });
      await apiServices.core.settings({
        'feature_flags.overrides': { 'vega.legacyPanelReplacement': null },
      });
    });

    const getReplacementPanel = (apiClient: ApiClientFixture, savedObjectId: string) =>
      apiClient.post(LEGACY_PANEL_REPLACEMENT_API_PATH, {
        headers: { ...LEGACY_PANEL_REPLACEMENT_HEADERS, ...viewerCredentials.apiKeyHeader },
        body: { savedObjectId, ...panelSettings },
        responseType: 'json',
      });

    apiTest(
      'should replace a Vega visualization with a legacy-referencing vega panel',
      async ({ apiClient }) => {
        const response = await getReplacementPanel(apiClient, vegaId);

        expect(response).toHaveStatusCode(200);
        expect(response.body).toStrictEqual({
          replacementPanel: {
            type: 'vega',
            config: { legacy_ref_id: vegaId, ...panelSettings },
          },
        });
      }
    );

    apiTest('should replace a Vega visualization over the limits', async ({ apiClient }) => {
      const response = await getReplacementPanel(apiClient, overLimitId);

      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual({
        replacementPanel: {
          type: 'vega',
          config: { legacy_ref_id: overLimitId, ...panelSettings },
        },
      });
    });

    apiTest('should keep a visualization that is not Vega', async ({ apiClient }) => {
      const response = await getReplacementPanel(apiClient, notVegaId);

      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual({});
    });

    apiTest('should return 404 for a non-existent id', async ({ apiClient }) => {
      const response = await getReplacementPanel(apiClient, 'does-not-exist');

      expect(response).toHaveStatusCode(404);
    });

    apiTest(
      'should keep a Vega visualization when vega.legacyPanelReplacement is off',
      async ({ apiClient, apiServices }) => {
        await apiServices.core.settings({
          'feature_flags.overrides': { 'vega.legacyPanelReplacement': false },
        });

        const response = await getReplacementPanel(apiClient, vegaId);

        expect(response).toHaveStatusCode(200);
        expect(response.body).toStrictEqual({});
        await apiServices.core.settings({
          'feature_flags.overrides': { 'vega.legacyPanelReplacement': true },
        });
      }
    );
  }
);

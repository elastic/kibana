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
import {
  apiTest,
  LEGACY_VISUALIZATION_API_PATH,
  LEGACY_VISUALIZATION_HEADERS,
  VEGA_FILTER_DATA_VIEW_ID,
} from '../fixtures';

const FILTER_INDEX_REF_NAME = 'kibanaSavedObjectMeta.searchSourceJSON.filter[0].meta.index';

const createLegacyVisualization = ({
  visState,
  searchSource = {},
  references = [],
}: {
  visState: Record<string, unknown>;
  searchSource?: Record<string, unknown>;
  references?: Array<{ name: string; type: string; id: string }>;
}) => ({
  type: 'visualization',
  overwrite: false,
  attributes: {
    title: 'Legacy Vega',
    description: 'Legacy description',
    visState: JSON.stringify({ title: 'Legacy Vega', aggs: [], ...visState }),
    uiStateJSON: '{}',
    version: 1,
    kibanaSavedObjectMeta: { searchSourceJSON: JSON.stringify(searchSource) },
  },
  references,
});

// Flipping the feature flag at runtime needs `coreApp.allowDynamicConfigOverrides`, which only local
// Scout servers enable.
apiTest.describe('vega - get legacy visualization', { tag: '@local-stateful-classic' }, () => {
  let viewerCredentials: RoleApiCredentials;
  let vegaId: string;
  let noSpecId: string;
  let notVegaId: string;

  apiTest.beforeAll(async ({ apiServices, requestAuth, kbnClient }) => {
    await apiServices.core.settings({
      'feature_flags.overrides': { 'vega.legacyPanelReplacement': true },
    });
    viewerCredentials = await requestAuth.getApiKeyForViewer();

    ({ id: vegaId } = await kbnClient.savedObjects.create(
      createLegacyVisualization({
        visState: { type: 'vega', params: { spec: '{ mark: bar }' } },
        searchSource: {
          query: { query: 'status:active', language: 'kuery' },
          filter: [
            {
              meta: {
                indexRefName: FILTER_INDEX_REF_NAME,
                key: 'host.name',
                params: { query: 'web-01' },
                type: 'phrase',
              },
              query: { match_phrase: { 'host.name': 'web-01' } },
            },
          ],
        },
        references: [
          { name: FILTER_INDEX_REF_NAME, type: 'index-pattern', id: VEGA_FILTER_DATA_VIEW_ID },
        ],
      })
    ));
    ({ id: noSpecId } = await kbnClient.savedObjects.create(
      createLegacyVisualization({ visState: { type: 'vega', params: {} } })
    ));
    ({ id: notVegaId } = await kbnClient.savedObjects.create(
      createLegacyVisualization({ visState: { type: 'markdown', params: { markdown: '# Hi' } } })
    ));
  });

  apiTest.afterAll(async ({ apiServices, kbnClient }) => {
    await kbnClient.savedObjects.clean({ types: ['visualization'] });
    await apiServices.core.settings({
      'feature_flags.overrides': { 'vega.legacyPanelReplacement': null },
    });
  });

  const getLegacyVisualization = (apiClient: ApiClientFixture, id: string) =>
    apiClient.get(`${LEGACY_VISUALIZATION_API_PATH}/${id}`, {
      headers: { ...LEGACY_VISUALIZATION_HEADERS, ...viewerCredentials.apiKeyHeader },
      responseType: 'json',
    });

  apiTest(
    'should return the converted spec, query and filters with the title and description',
    async ({ apiClient }) => {
      const response = await getLegacyVisualization(apiClient, vegaId);

      expect(response).toHaveStatusCode(200);
      expect(response.body).toMatchObject({
        title: 'Legacy Vega',
        description: 'Legacy description',
        spec: { format: 'hjson', value: '{ mark: bar }' },
        query: { expression: 'status:active', language: 'kql' },
      });
      expect(response.body.filters).toHaveLength(1);
      expect(response.body.filters[0]).toMatchObject({
        data_view_id: VEGA_FILTER_DATA_VIEW_ID,
        condition: { field: 'host.name', operator: 'is', value: 'web-01' },
      });
    }
  );

  apiTest('should return 404 for a non-existent id', async ({ apiClient }) => {
    const response = await getLegacyVisualization(apiClient, 'does-not-exist');

    expect(response).toHaveStatusCode(404);
  });

  apiTest('should return 404 for a visualization that is not Vega', async ({ apiClient }) => {
    const response = await getLegacyVisualization(apiClient, notVegaId);

    expect(response).toHaveStatusCode(404);
  });

  apiTest(
    'should return an error for a Vega visualization without a spec',
    async ({ apiClient }) => {
      const response = await getLegacyVisualization(apiClient, noSpecId);

      expect(response).toHaveStatusCode(400);
    }
  );

  apiTest(
    'should return 404 when vega.legacyPanelReplacement is off',
    async ({ apiClient, apiServices }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': { 'vega.legacyPanelReplacement': false },
      });

      const response = await getLegacyVisualization(apiClient, vegaId);

      expect(response).toHaveStatusCode(404);
      await apiServices.core.settings({
        'feature_flags.overrides': { 'vega.legacyPanelReplacement': true },
      });
    }
  );
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ApiClientFixture, KbnClient, RoleApiCredentials } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import {
  apiTest,
  LEGACY_PANEL_REPLACEMENT_HEADERS,
  LEGACY_VISUALIZATION_API_PATH,
  VEGA_FILTER_DATA_VIEW_ID,
} from '../fixtures';

const FILTER_INDEX_REF_NAME = 'kibanaSavedObjectMeta.searchSourceJSON.filter[0].meta.index';
const UI_STATE_JSON = '{"vis":{"legendOpen":false}}';
const TAG_ID = 'legacy-vega-update-tag';
const SAVED_SEARCH_ID = 'legacy-vega-update-search';

const updateBody = {
  title: 'Updated Vega',
  description: 'Updated description',
  spec: { format: 'hjson', value: '{ mark: line }' },
  query: { expression: 'status:error', language: 'lucene' },
  filters: [
    {
      type: 'condition',
      data_view_id: VEGA_FILTER_DATA_VIEW_ID,
      condition: { field: 'host.name', operator: 'is', value: 'web-02' },
    },
  ],
};

const createLegacyVisualization = (kbnClient: KbnClient, visState: Record<string, unknown>) =>
  kbnClient.savedObjects.create({
    type: 'visualization',
    overwrite: false,
    attributes: {
      title: 'Legacy Vega',
      description: 'Legacy description',
      visState: JSON.stringify({ title: 'Legacy Vega', aggs: [], ...visState }),
      uiStateJSON: UI_STATE_JSON,
      savedSearchRefName: 'search_0',
      version: 1,
      kibanaSavedObjectMeta: {
        searchSourceJSON: JSON.stringify({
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
        }),
      },
    },
    references: [
      { name: FILTER_INDEX_REF_NAME, type: 'index-pattern', id: 'old-filter-data-view' },
      { name: 'search_0', type: 'search', id: SAVED_SEARCH_ID },
      { name: `tag-ref-${TAG_ID}`, type: 'tag', id: TAG_ID },
    ],
  });

// Flipping the feature flag at runtime needs `coreApp.allowDynamicConfigOverrides`, which only local
// Scout servers enable.
apiTest.describe('vega - update legacy visualization', { tag: '@local-stateful-classic' }, () => {
  let editorCredentials: RoleApiCredentials;
  let viewerCredentials: RoleApiCredentials;
  let vegaId: string;
  let notVegaId: string;

  apiTest.beforeAll(async ({ apiServices, requestAuth }) => {
    await apiServices.core.settings({
      'feature_flags.overrides': { 'vega.legacyPanelReplacement': true },
    });
    editorCredentials = await requestAuth.getApiKeyForPrivilegedUser();
    viewerCredentials = await requestAuth.getApiKeyForViewer();
  });

  apiTest.beforeEach(async ({ kbnClient }) => {
    ({ id: vegaId } = await createLegacyVisualization(kbnClient, {
      type: 'vega',
      params: { spec: '{ mark: bar }' },
    }));
    ({ id: notVegaId } = await createLegacyVisualization(kbnClient, {
      type: 'markdown',
      params: { markdown: '# Hi' },
    }));
  });

  apiTest.afterEach(async ({ kbnClient }) => {
    await kbnClient.savedObjects.clean({ types: ['visualization'] });
  });

  apiTest.afterAll(async ({ apiServices }) => {
    await apiServices.core.settings({
      'feature_flags.overrides': { 'vega.legacyPanelReplacement': null },
    });
  });

  const updateLegacyVisualization = (
    apiClient: ApiClientFixture,
    id: string,
    body: Record<string, unknown> = updateBody,
    credentials: RoleApiCredentials = editorCredentials
  ) =>
    apiClient.put(`${LEGACY_VISUALIZATION_API_PATH}/${id}`, {
      headers: { ...LEGACY_PANEL_REPLACEMENT_HEADERS, ...credentials.apiKeyHeader },
      body,
      responseType: 'json',
    });

  apiTest(
    'should replace the title, description, spec, query and filters',
    async ({ apiClient, kbnClient }) => {
      const response = await updateLegacyVisualization(apiClient, vegaId);

      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual(updateBody);

      const { attributes } = await kbnClient.savedObjects.get({
        type: 'visualization',
        id: vegaId,
      });
      expect(attributes.title).toBe('Updated Vega');
      expect(attributes.description).toBe('Updated description');
      const visState = JSON.parse(attributes.visState as string);
      expect(visState).toMatchObject({
        title: 'Updated Vega',
        type: 'vega',
        params: { spec: '{ mark: line }' },
      });
      const searchSource = JSON.parse(
        (attributes.kibanaSavedObjectMeta as { searchSourceJSON: string }).searchSourceJSON
      );
      expect(searchSource.query).toStrictEqual({ query: 'status:error', language: 'lucene' });
      expect(searchSource.filter).toHaveLength(1);
      expect(searchSource.filter[0].meta).toMatchObject({
        indexRefName: FILTER_INDEX_REF_NAME,
        key: 'host.name',
      });
    }
  );

  apiTest(
    'should keep the uiState, saved search and tags, and reference the new filter data view',
    async ({ apiClient, kbnClient }) => {
      await updateLegacyVisualization(apiClient, vegaId);

      const { attributes, references } = await kbnClient.savedObjects.get({
        type: 'visualization',
        id: vegaId,
      });
      expect(attributes.uiStateJSON).toBe(UI_STATE_JSON);
      expect(attributes.savedSearchRefName).toBe('search_0');
      const byName = (left: { name: string }, right: { name: string }) =>
        left.name.localeCompare(right.name);
      expect([...references].sort(byName)).toStrictEqual(
        [
          { name: 'search_0', type: 'search', id: SAVED_SEARCH_ID },
          { name: `tag-ref-${TAG_ID}`, type: 'tag', id: TAG_ID },
          { name: FILTER_INDEX_REF_NAME, type: 'index-pattern', id: VEGA_FILTER_DATA_VIEW_ID },
        ].sort(byName)
      );
    }
  );

  apiTest('should read back the saved content', async ({ apiClient }) => {
    await updateLegacyVisualization(apiClient, vegaId, {
      title: 'JSON Vega',
      spec: { format: 'json', value: { mark: 'point' } },
    });

    const response = await apiClient.get(`${LEGACY_VISUALIZATION_API_PATH}/${vegaId}`, {
      headers: { ...LEGACY_PANEL_REPLACEMENT_HEADERS, ...viewerCredentials.apiKeyHeader },
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(200);
    // The query and filters that weren't sent are cleared.
    expect(response.body).toStrictEqual({
      title: 'JSON Vega',
      spec: { format: 'json', value: { mark: 'point' } },
    });
  });

  apiTest('should return 404 for a non-existent id', async ({ apiClient }) => {
    const response = await updateLegacyVisualization(apiClient, 'does-not-exist');

    expect(response).toHaveStatusCode(404);
  });

  apiTest(
    'should return 404 for a visualization that is not Vega, and leave it unchanged',
    async ({ apiClient, kbnClient }) => {
      const response = await updateLegacyVisualization(apiClient, notVegaId);

      expect(response).toHaveStatusCode(404);
      const { attributes } = await kbnClient.savedObjects.get({
        type: 'visualization',
        id: notVegaId,
      });
      expect(attributes.title).toBe('Legacy Vega');
    }
  );

  apiTest('should reject a body over the vega limits', async ({ apiClient }) => {
    const response = await updateLegacyVisualization(apiClient, vegaId, {
      ...updateBody,
      spec: { format: 'hjson', value: 'a'.repeat(1_000_001) },
    });

    expect(response).toHaveStatusCode(400);
  });

  apiTest(
    'should return 403 for a viewer, and leave the visualization unchanged',
    async ({ apiClient, kbnClient }) => {
      const response = await updateLegacyVisualization(
        apiClient,
        vegaId,
        updateBody,
        viewerCredentials
      );

      expect(response).toHaveStatusCode(403);
      const { attributes } = await kbnClient.savedObjects.get({
        type: 'visualization',
        id: vegaId,
      });
      expect(attributes.title).toBe('Legacy Vega');
    }
  );

  apiTest(
    'should return 404 when vega.legacyPanelReplacement is off',
    async ({ apiClient, apiServices, kbnClient }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': { 'vega.legacyPanelReplacement': false },
      });

      const response = await updateLegacyVisualization(apiClient, vegaId);

      expect(response).toHaveStatusCode(404);
      await apiServices.core.settings({
        'feature_flags.overrides': { 'vega.legacyPanelReplacement': true },
      });
      const { attributes } = await kbnClient.savedObjects.get({
        type: 'visualization',
        id: vegaId,
      });
      expect(attributes.title).toBe('Legacy Vega');
    }
  );
});

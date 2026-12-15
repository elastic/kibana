/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { apiTest, tags, type RoleApiCredentials } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { DASHBOARD_API_PATH, DASHBOARD_API_VERSION } from '@kbn/scout/constants';
import {
  BASE_HEADERS,
  COMMON_HEADERS as DISCOVER_SESSION_HEADERS,
  DISCOVER_SESSION_API_BASE_PATH,
} from '../fixtures/constants';

const DASHBOARD_HEADERS = {
  ...BASE_HEADERS,
  'elastic-api-version': DASHBOARD_API_VERSION,
} as const;

const LEGACY_DISCOVER_PANEL_KEYS = [
  'attributes',
  'embeddableConfig',
  'kibanaSavedObjectMeta',
  'panelConfig',
  'savedObjectId',
  'searchSourceJSON',
  'selectedTabId',
] as const;

// A stored panel keeps its IDs in the dashboard references, not in its config
const UNSTORED_DISCOVER_PANEL_KEYS = [...LEGACY_DISCOVER_PANEL_KEYS, 'ref_id', 'data_view_id'];

const expectNoKeys = (value: object, keys: readonly string[]) => {
  const serializedValue = JSON.stringify(value);

  for (const key of keys) {
    expect(serializedValue).not.toContain(`"${key}"`);
  }
};

const expectNoLegacyDiscoverPanelKeys = (panels: readonly object[]) =>
  expectNoKeys(panels, LEGACY_DISCOVER_PANEL_KEYS);

apiTest.describe(
  'dashboards - Discover session panel round trip',
  { tag: tags.deploymentAgnostic },
  () => {
    let editorCredentials: RoleApiCredentials;

    apiTest.beforeAll(async ({ requestAuth }) => {
      editorCredentials = await requestAuth.getApiKeyForPrivilegedUser();
    });

    apiTest.afterAll(async ({ kbnClient }) => {
      await kbnClient.savedObjects.clean({ types: ['search', 'dashboard'] });
    });

    apiTest(
      'preserves the public by-reference and by-value panel shapes, including saved profile state',
      async ({ apiClient, kbnClient }) => {
        const sessionResponse = await apiTest.step('create Discover session', async () => {
          const response = await apiClient.post(DISCOVER_SESSION_API_BASE_PATH, {
            headers: {
              ...DISCOVER_SESSION_HEADERS,
              ...editorCredentials.apiKeyHeader,
            },
            body: {
              title: `Discover session for Dashboard API ${Date.now()} ${Math.random()}`,
              tabs: [
                {
                  id: 'first-tab',
                  label: 'First tab',
                  data_source: {
                    type: 'esql',
                    query: 'FROM logs-* | LIMIT 10',
                  },
                },
                {
                  id: 'selected-tab',
                  label: 'Selected tab',
                  data_source: {
                    type: 'esql',
                    query: 'FROM logs-* | WHERE bytes > 5000 | LIMIT 10',
                  },
                },
              ],
            },
            responseType: 'json',
          });

          expect(response).toHaveStatusCode(201);
          return response;
        });

        const byReferenceConfig = {
          title: 'Discover by reference',
          ref_id: sessionResponse.body.id,
          selected_tab_id: 'selected-tab',
          overrides: {
            column_order: ['bytes', 'clientip'],
            column_settings: {
              bytes: { width: 180 },
            },
            sort: [{ name: 'bytes', direction: 'asc' }],
            density: 'compact',
            row_height: 2,
          },
        };
        const byValueTab = {
          column_order: ['clientip', 'bytes'],
          column_settings: {
            bytes: { width: 180 },
          },
          sort: [{ name: 'bytes', direction: 'asc' }],
          density: 'compact',
          row_height: 2,
          query: { language: 'kql', expression: 'response: 200' },
          filters: [],
          data_source: {
            type: 'data_view_reference',
            ref_id: 'unresolved-data-view',
          },
          view_mode: 'documents',
        };
        const byValueMetricsTab = {
          type: 'metrics',
          dimensions: ['host.name', 'service.name'],
          search_term: 'cpu',
          counter_aggregation: 'max',
          gauge_aggregation: 'min',
          histogram_percentile: 'p99',
          grid_sort_field: 'recency',
          grid_sort_direction: 'desc',
          data_source: {
            type: 'esql',
            query: 'TS metrics-* | LIMIT 10',
          },
        };
        const byValueInlineTab = {
          data_source: {
            type: 'data_view_spec',
            index_pattern: 'logs-*',
            time_field: '@timestamp',
          },
          filters: [
            {
              type: 'condition',
              condition: { field: 'service.name', operator: 'is', value: 'checkout' },
            },
            {
              type: 'condition',
              data_view_id: 'foreign-data-view',
              condition: { field: 'service.name', operator: 'is', value: 'api' },
            },
          ],
        };

        const createResponse = await apiTest.step('create source dashboard', async () => {
          const response = await apiClient.post(DASHBOARD_API_PATH, {
            headers: {
              ...DASHBOARD_HEADERS,
              ...editorCredentials.apiKeyHeader,
            },
            body: {
              title: `Discover panel round trip source ${Date.now()} ${Math.random()}`,
              panels: [
                {
                  id: 'discover-by-reference',
                  grid: { x: 0, y: 0, w: 24, h: 15 },
                  type: 'discover_session',
                  config: byReferenceConfig,
                },
                {
                  id: 'discover-by-value',
                  grid: { x: 24, y: 0, w: 24, h: 15 },
                  type: 'discover_session',
                  config: {
                    title: 'Discover by value',
                    tabs: [byValueTab],
                  },
                },
                {
                  id: 'discover-by-value-metrics',
                  grid: { x: 0, y: 15, w: 24, h: 15 },
                  type: 'discover_session',
                  config: {
                    title: 'Discover by value with metrics state',
                    tabs: [byValueMetricsTab],
                  },
                },
                {
                  id: 'discover-by-value-inline',
                  grid: { x: 24, y: 15, w: 24, h: 15 },
                  type: 'discover_session',
                  config: {
                    title: 'Discover by value with inline filters',
                    tabs: [byValueInlineTab],
                  },
                },
              ],
            },
            responseType: 'json',
          });

          expect(response).toHaveStatusCode(201);
          return response;
        });

        await apiTest.step('check the stored panels', async () => {
          const storedDashboard = await kbnClient.savedObjects.get<{ panelsJSON: string }>({
            type: 'dashboard',
            id: createResponse.body.id,
          });
          const storedPanels: Array<{ panelIndex: string; embeddableConfig: object }> = JSON.parse(
            storedDashboard.attributes.panelsJSON
          );
          const storedConfigs = Object.fromEntries(
            storedPanels.map(({ panelIndex, embeddableConfig }) => [panelIndex, embeddableConfig])
          );
          const [inlineFilter, { data_view_id: foreignDataViewId, ...foreignFilter }] =
            byValueInlineTab.filters;

          expect(storedConfigs['discover-by-reference']).toMatchObject({
            selected_tab_id: byReferenceConfig.selected_tab_id,
            overrides: byReferenceConfig.overrides,
          });
          expect(storedConfigs['discover-by-value']).toMatchObject({
            tabs: [
              {
                ...byValueTab,
                data_source: {
                  type: 'data_view_reference',
                  ref_name: 'tabs[0].data_source.ref_id',
                },
              },
            ],
          });
          expect(storedConfigs['discover-by-value-metrics']).toMatchObject({
            tabs: [byValueMetricsTab],
          });
          expect(storedConfigs['discover-by-value-inline']).toMatchObject({
            tabs: [
              {
                data_source: byValueInlineTab.data_source,
                filters: [
                  inlineFilter,
                  { ...foreignFilter, data_view_ref_name: 'tabs[0].filters[1].data_view_id' },
                ],
              },
            ],
          });
          expectNoKeys(storedConfigs, UNSTORED_DISCOVER_PANEL_KEYS);
          expect(storedDashboard.references).toStrictEqual(
            expect.arrayContaining([
              {
                name: 'discover-by-reference:savedObjectRef',
                type: 'search',
                id: sessionResponse.body.id,
              },
              {
                name: 'discover-by-value:tabs[0].data_source.ref_id',
                type: 'index-pattern',
                id: byValueTab.data_source.ref_id,
              },
              {
                name: 'discover-by-value-inline:tabs[0].filters[1].data_view_id',
                type: 'index-pattern',
                id: foreignDataViewId,
              },
            ])
          );
        });

        const sourceResponse = await apiTest.step('read source dashboard', async () => {
          const response = await apiClient.get(`${DASHBOARD_API_PATH}/${createResponse.body.id}`, {
            headers: {
              ...DASHBOARD_HEADERS,
              ...editorCredentials.apiKeyHeader,
            },
            responseType: 'json',
          });

          expect(response).toHaveStatusCode(200);
          expect(response.body.warnings).toBeUndefined();
          expect(response.body.data.panels).toStrictEqual([
            expect.objectContaining({
              id: 'discover-by-reference',
              type: 'discover_session',
              config: expect.objectContaining(byReferenceConfig),
            }),
            expect.objectContaining({
              id: 'discover-by-value',
              type: 'discover_session',
              config: expect.objectContaining({
                title: 'Discover by value',
                tabs: [expect.objectContaining(byValueTab)],
              }),
            }),
            expect.objectContaining({
              id: 'discover-by-value-metrics',
              type: 'discover_session',
              config: expect.objectContaining({
                title: 'Discover by value with metrics state',
                tabs: [expect.objectContaining(byValueMetricsTab)],
              }),
            }),
            expect.objectContaining({
              id: 'discover-by-value-inline',
              type: 'discover_session',
              config: expect.objectContaining({
                title: 'Discover by value with inline filters',
                tabs: [expect.objectContaining(byValueInlineTab)],
              }),
            }),
          ]);
          expectNoLegacyDiscoverPanelKeys(response.body.data.panels);
          return response;
        });

        const cloneResponse = await apiTest.step('clone dashboard', async () => {
          const response = await apiClient.post(DASHBOARD_API_PATH, {
            headers: {
              ...DASHBOARD_HEADERS,
              ...editorCredentials.apiKeyHeader,
            },
            body: {
              title: `Discover panel round trip clone ${Date.now()} ${Math.random()}`,
              panels: sourceResponse.body.data.panels,
            },
            responseType: 'json',
          });

          expect(response).toHaveStatusCode(201);
          return response;
        });

        await apiTest.step('read cloned dashboard', async () => {
          const cloneReadResponse = await apiClient.get(
            `${DASHBOARD_API_PATH}/${cloneResponse.body.id}`,
            {
              headers: {
                ...DASHBOARD_HEADERS,
                ...editorCredentials.apiKeyHeader,
              },
              responseType: 'json',
            }
          );

          expect(cloneReadResponse).toHaveStatusCode(200);
          expect(cloneReadResponse.body.warnings).toBeUndefined();
          expect(cloneReadResponse.body.data.panels).toStrictEqual(sourceResponse.body.data.panels);
          expectNoLegacyDiscoverPanelKeys(cloneReadResponse.body.data.panels);
        });
      }
    );
  }
);

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { randomUUID } from 'crypto';
import type { RoleApiCredentials } from '@kbn/scout';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { apiTest, COMMON_HEADERS, DASHBOARD_API_PATH } from '../fixtures';

const HISTORY_PATH = 'internal/dashboard/change_history';
// The Dashboard app routes store panels in the Dashboard app format, as change history snapshots
const DASHBOARD_APP_PATH = 'internal/dashboards/app';
const DASHBOARD_APP_HEADERS = {
  'kbn-xsrf': 'some-xsrf-token',
  'x-elastic-internal-origin': 'kibana',
  'elastic-api-version': '1',
} as const;
const LEGACY_VEGA_PANEL_REPLACEMENT_FLAG = 'vega.legacyPanelReplacement';
// History events are written without waiting for a refresh
const HISTORY_SEARCHABLE_TIMEOUT = 30_000;

apiTest.describe(
  'dashboard change history - panel replacement',
  { tag: tags.stateful.classic },
  () => {
    const dashboardId = `history-panel-replacement-${randomUUID()}`;
    let editorCredentials: RoleApiCredentials;

    const legacyVegaPanel = {
      id: 'legacy-vega-panel',
      type: 'legacy_vis',
      grid: { x: 0, y: 0, w: 24, h: 15 },
      config: {
        title: 'Legacy Vega',
        savedVis: {
          title: 'Legacy Vega',
          type: 'vega',
          params: { spec: '{ mark: point }' },
          data: { aggs: [], searchSource: {} },
        },
      },
    };

    apiTest.beforeAll(async ({ requestAuth }) => {
      editorCredentials = await requestAuth.getApiKey('editor');
    });

    apiTest.afterAll(async ({ apiClient, apiServices }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': { [LEGACY_VEGA_PANEL_REPLACEMENT_FLAG]: null },
      });
      const deleted = await apiClient.delete(`${DASHBOARD_API_PATH}/${dashboardId}`, {
        headers: { ...COMMON_HEADERS, ...editorCredentials.apiKeyHeader },
      });
      expect(deleted).toHaveStatusCode(204);
    });

    apiTest(
      'with the flag on, a version with a by-value legacy Vega panel previews as a Vega panel',
      async ({ apiClient, apiServices }) => {
        const headers = { ...DASHBOARD_APP_HEADERS, ...editorCredentials.apiKeyHeader };

        // the flag is off while saving, so the version is recorded with the legacy panel
        await apiServices.core.settings({
          'feature_flags.overrides': { [LEGACY_VEGA_PANEL_REPLACEMENT_FLAG]: false },
        });
        const created = await apiClient.put(`${DASHBOARD_APP_PATH}/${dashboardId}`, {
          headers,
          body: { title: 'Legacy Vega history', panels: [legacyVegaPanel] },
          responseType: 'json',
        });
        expect(created).toHaveStatusCode(201);

        let changeId = '';
        await expect
          .poll(
            async () => {
              const list = await apiClient.get(`${HISTORY_PATH}/${dashboardId}`, {
                headers,
                responseType: 'json',
              });
              changeId = list.body.items?.[0]?.id ?? '';
              return list.body.total;
            },
            { timeout: HISTORY_SEARCHABLE_TIMEOUT }
          )
          .toBe(1);

        // The details route searches the history too, and consecutive searches can be served by shard
        // copies sitting at different refresh points, so the version the list saw may not be
        // searchable yet: read the panels from the response that found it
        const getVersionPanels = async () => {
          let panels: Array<{ type: string }> = [];
          await expect
            .poll(
              async () => {
                const details = await apiClient.get(`${HISTORY_PATH}/${dashboardId}/${changeId}`, {
                  headers,
                  responseType: 'json',
                });
                panels = details.body.snapshot?.panels ?? [];
                return details.statusCode;
              },
              { timeout: HISTORY_SEARCHABLE_TIMEOUT }
            )
            .toBe(200);
          return panels;
        };

        const [storedPanel] = await getVersionPanels();
        expect(storedPanel.type).toBe('legacy_vis');

        await apiServices.core.settings({
          'feature_flags.overrides': { [LEGACY_VEGA_PANEL_REPLACEMENT_FLAG]: true },
        });
        const [previewedPanel] = await getVersionPanels();
        expect(previewedPanel).toMatchObject({
          id: legacyVegaPanel.id,
          type: 'vega',
          grid: legacyVegaPanel.grid,
          config: {
            title: 'Legacy Vega',
            spec: { format: 'hjson', value: '{ mark: point }' },
          },
        });
      }
    );
  }
);

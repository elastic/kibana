/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { v4 as uuidv4 } from 'uuid';
import type { RoleApiCredentials } from '@kbn/scout';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { apiTest, COMMON_HEADERS, DASHBOARD_API_PATH } from '../fixtures';

const SOURCE_SPACE = 'export-refs-body-source';
const DESTINATION_SPACE = 'export-refs-body-destination';
const SPACES = [SOURCE_SPACE, DESTINATION_SPACE];

const DATA_VIEW = 'export-refs-body-data-view';
const DASHBOARD = 'export-refs-body-dashboard';

const spacePath = (space: string, path: string) => `/s/${space}/${path}`;

apiTest.describe(
  'dashboards - import a dashboard body wrapped as a one-object Export file',
  { tag: tags.stateful.classic },
  () => {
    let adminCredentials: RoleApiCredentials;
    // The body GA Export → JSON downloads: the dashboard checked by the internal `_sanitize` route.
    let dashboardBody: Record<string, unknown>;

    apiTest.beforeAll(async ({ apiClient, kbnClient, requestAuth }) => {
      adminCredentials = await requestAuth.getApiKeyForAdmin();
      const headers = { ...COMMON_HEADERS, ...adminCredentials.apiKeyHeader };
      for (const id of SPACES) {
        await kbnClient.spaces.create({ id, name: id });
      }
      await kbnClient.savedObjects.create({
        type: 'index-pattern',
        id: DATA_VIEW,
        space: SOURCE_SPACE,
        overwrite: true,
        attributes: { title: 'body-*', name: 'Body' },
      });
      const created = await apiClient.put(
        spacePath(SOURCE_SPACE, `${DASHBOARD_API_PATH}/${DASHBOARD}`),
        {
          headers,
          body: {
            title: 'From Export to JSON',
            pinned_panels: [
              {
                type: 'options_list_control',
                config: { data_view_id: DATA_VIEW, field_name: 'host.name' },
              },
            ],
          },
          responseType: 'json',
        }
      );
      expect(created).toHaveStatusCode(201);

      const sanitized = await apiClient.post(
        spacePath(SOURCE_SPACE, 'internal/dashboards/_sanitize'),
        {
          headers: { ...headers, 'elastic-api-version': '1' },
          body: created.body.data,
          responseType: 'json',
        }
      );
      expect(sanitized).toHaveStatusCode(200);
      dashboardBody = sanitized.body.data;
    });

    apiTest.afterAll(async ({ kbnClient }) => {
      for (const id of SPACES) {
        await kbnClient.spaces.delete(id);
      }
    });

    apiTest(
      'creates the dashboard under its new ID and warns that its data view is missing',
      async ({ apiClient }) => {
        const headers = { ...COMMON_HEADERS, ...adminCredentials.apiKeyHeader };
        const id = uuidv4();

        const response = await apiClient.post(
          spacePath(DESTINATION_SPACE, `${DASHBOARD_API_PATH}/_import`),
          {
            headers,
            body: { objects: [{ type: 'dashboard', id, data: dashboardBody }] },
            responseType: 'json',
          }
        );

        expect(response).toHaveStatusCode(200);
        expect(response.body).toStrictEqual({
          success: true,
          results: [{ type: 'dashboard', id, destination_id: id, status: 'created' }],
          warnings: [
            {
              type: 'missing_reference',
              from: { type: 'dashboard', id },
              reference: { type: 'index-pattern', id: DATA_VIEW },
            },
          ],
          type_labels: {
            dashboard: { singular: 'Dashboard', plural: 'Dashboards' },
            'index-pattern': { singular: 'Data view', plural: 'Data views' },
          },
        });

        const dashboard = await apiClient.get(
          spacePath(DESTINATION_SPACE, `${DASHBOARD_API_PATH}/${id}`),
          { headers, responseType: 'json' }
        );
        expect(dashboard).toHaveStatusCode(200);
        expect(dashboard.body.data.title).toBe('From Export to JSON');
      }
    );
  }
);

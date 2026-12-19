/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { SavedObjectTypeIdTuple } from '@kbn/core/server';
import type { ApiClientFixture, RoleApiCredentials } from '@kbn/scout';
import { tags } from '@kbn/scout';
import type { ExportReferencedObjectsResponse } from '@kbn/saved-objects-management-plugin/common';
import { expect } from '@kbn/scout/api';
import { apiTest, COMMON_HEADERS, DASHBOARD_API_PATH } from '../fixtures';

const SPACE = 'export-refs-exclude';

const DATA_VIEW = 'export-refs-exclude-logs';
const MISSING_DATA_VIEW = 'export-refs-exclude-missing';
const TAG = 'export-refs-exclude-tag';
const LENS = 'export-refs-exclude-lens';
const DASHBOARD = 'export-refs-exclude-dashboard';

const LIBRARY_API_VERSION = '2023-10-31';

// The default `savedObjects.maxImportExportSize`.
const MAX_IMPORT_EXPORT_SIZE = 10000;

type ExportedObject = ExportReferencedObjectsResponse['objects'][number];
type ExportProblem = ExportReferencedObjectsResponse['problems'][number];

const toTypeAndId = ({ type, id }: SavedObjectTypeIdTuple) => ({ type, id });

apiTest.describe(
  'dashboards - export leaves out excluded objects',
  { tag: tags.stateful.classic },
  () => {
    let adminCredentials: RoleApiCredentials;

    const request = (
      apiClient: ApiClientFixture,
      method: 'put' | 'post',
      path: string,
      { body, version }: { body: object; version?: string }
    ) =>
      apiClient[method](`/s/${SPACE}/${path}`, {
        headers: {
          ...COMMON_HEADERS,
          ...(version && { 'elastic-api-version': version }),
          ...adminCredentials.apiKeyHeader,
        },
        body,
        responseType: 'json',
      });

    const exportDashboards = (apiClient: ApiClientFixture, body: object) =>
      request(apiClient, 'post', `${DASHBOARD_API_PATH}/_export`, { body });

    const exportedObjects = (body: ExportReferencedObjectsResponse) =>
      (body.objects as ExportedObject[]).map(toTypeAndId);

    const isExported = (body: ExportReferencedObjectsResponse, type: string, id: string) =>
      (body.objects as ExportedObject[]).some((object) => object.type === type && object.id === id);

    apiTest.beforeAll(async ({ apiClient, kbnClient, requestAuth }) => {
      adminCredentials = await requestAuth.getApiKeyForAdmin();
      await kbnClient.spaces.create({ id: SPACE, name: SPACE });

      await kbnClient.savedObjects.create({
        type: 'index-pattern',
        id: DATA_VIEW,
        space: SPACE,
        overwrite: true,
        attributes: { title: 'logs-*', name: 'Logs', timeFieldName: '@timestamp' },
        references: [],
      });
      await kbnClient.savedObjects.create({
        type: 'tag',
        id: TAG,
        space: SPACE,
        overwrite: true,
        attributes: { name: 'Exclude', description: '', color: '#772299' },
        references: [],
      });

      const lens = await request(apiClient, 'put', `api/visualizations/${LENS}`, {
        version: LIBRARY_API_VERSION,
        body: {
          type: 'metric',
          title: 'Total requests',
          data_source: { type: 'data_view_reference', ref_id: DATA_VIEW },
          metrics: [{ type: 'primary', operation: 'count' }],
        },
      });
      expect(lens).toHaveStatusCode(201);

      // The dashboard points to the Lens item, which points to the data view, and the dashboard
      // also points to the tag and to a data view that doesn't exist.
      const dashboard = await request(apiClient, 'put', `${DASHBOARD_API_PATH}/${DASHBOARD}`, {
        body: {
          title: 'Exclude',
          tags: [TAG],
          panels: [{ type: 'vis', grid: { x: 0, y: 0, w: 24, h: 10 }, config: { ref_id: LENS } }],
          pinned_panels: [
            {
              type: 'options_list_control',
              config: { data_view_id: MISSING_DATA_VIEW, field_name: 'host.name' },
            },
          ],
        },
      });
      expect(dashboard).toHaveStatusCode(201);
    });

    apiTest.afterAll(async ({ kbnClient }) => {
      await kbnClient.spaces.delete(SPACE);
    });

    apiTest('leaves out an excluded data view, with no problem about it', async ({ apiClient }) => {
      const full = await exportDashboards(apiClient, { ids: [DASHBOARD] });
      expect(full).toHaveStatusCode(200);
      expect(isExported(full.body, 'index-pattern', DATA_VIEW)).toBe(true);

      const response = await exportDashboards(apiClient, {
        ids: [DASHBOARD],
        exclude: [{ type: 'index-pattern', id: DATA_VIEW }],
      });

      expect(response).toHaveStatusCode(200);
      expect(isExported(response.body, 'index-pattern', DATA_VIEW)).toBe(false);
      expect(exportedObjects(response.body)).toHaveLength(exportedObjects(full.body).length - 1);
      expect(
        (response.body.problems as ExportProblem[]).filter(({ id }) => id === DATA_VIEW)
      ).toStrictEqual([]);
    });

    apiTest(
      'leaves out an excluded Lens item, and still exports the data view it points to',
      async ({ apiClient }) => {
        const response = await exportDashboards(apiClient, {
          ids: [DASHBOARD],
          exclude: [{ type: 'lens', id: LENS }],
        });

        expect(response).toHaveStatusCode(200);
        expect(isExported(response.body, 'lens', LENS)).toBe(false);
        expect(isExported(response.body, 'index-pattern', DATA_VIEW)).toBe(true);
        expect(isExported(response.body, 'dashboard', DASHBOARD)).toBe(true);
      }
    );

    apiTest(
      'returns only the roots when every referenced object is excluded, and still reports missing references',
      async ({ apiClient }) => {
        const response = await exportDashboards(apiClient, {
          ids: [DASHBOARD],
          exclude: [
            { type: 'lens', id: LENS },
            { type: 'index-pattern', id: DATA_VIEW },
            { type: 'tag', id: TAG },
          ],
        });

        expect(response).toHaveStatusCode(200);
        expect(exportedObjects(response.body)).toStrictEqual([
          { type: 'dashboard', id: DASHBOARD },
        ]);
        expect(response.body.problems).toStrictEqual([
          {
            type: 'index-pattern',
            id: MISSING_DATA_VIEW,
            reason: 'not_found',
            message: expect.stringContaining(MISSING_DATA_VIEW),
            roots: [DASHBOARD],
          },
        ]);
      }
    );

    apiTest('ignores an excluded object the export does not reach', async ({ apiClient }) => {
      const full = await exportDashboards(apiClient, { ids: [DASHBOARD] });
      const response = await exportDashboards(apiClient, {
        ids: [DASHBOARD],
        exclude: [{ type: 'index-pattern', id: 'export-refs-exclude-unreached' }],
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual(full.body);
    });

    apiTest(
      'rejects excluding a root, and tells the caller to leave it out of ids',
      async ({ apiClient }) => {
        const response = await exportDashboards(apiClient, {
          ids: [DASHBOARD],
          exclude: [{ type: 'dashboard', id: DASHBOARD }],
        });

        expect(response).toHaveStatusCode(400);
        expect(response.body.message).toContain(DASHBOARD);
        expect(response.body.message).toContain('ids');
      }
    );

    apiTest('rejects an exclude list over the export size cap', async ({ apiClient }) => {
      const response = await exportDashboards(apiClient, {
        ids: [DASHBOARD],
        exclude: Array.from({ length: MAX_IMPORT_EXPORT_SIZE + 1 }, (_, index) => ({
          type: 'index-pattern',
          id: `${index}`,
        })),
      });

      expect(response).toHaveStatusCode(400);
    });

    apiTest(
      'rejects an over-length excluded id, and an entry without an id',
      async ({ apiClient }) => {
        for (const entry of [{ type: 'index-pattern', id: 'a'.repeat(513) }, { type: 'tag' }]) {
          const response = await exportDashboards(apiClient, {
            ids: [DASHBOARD],
            exclude: [entry],
          });
          expect(response).toHaveStatusCode(400);
        }
      }
    );
  }
);

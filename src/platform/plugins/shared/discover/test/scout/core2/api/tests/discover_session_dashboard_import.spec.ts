/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { randomUUID } from 'crypto';
import type { SavedObjectsImportSuccess } from '@kbn/core-saved-objects-common';
import { apiTest, tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { DASHBOARD_API_PATH, DASHBOARD_API_VERSION } from '@kbn/scout/constants';
import { createLegacyInlinePanel } from '../../../../../common/embeddable/transform_utils.fixtures';
import { BASE_HEADERS } from '../fixtures/constants';

apiTest.describe('Discover panel import', { tag: tags.deploymentAgnostic }, () => {
  const space = `discover-import-${randomUUID()}`;

  apiTest.beforeAll(async ({ apiServices }) => {
    await apiServices.spaces.create({ id: space, name: space });
  });

  apiTest.afterAll(async ({ apiServices }) => {
    await apiServices.spaces.delete(space);
  });

  apiTest(
    'upgrades a legacy panel on save and remaps only the external filter on import',
    async ({ apiClient, kbnClient, requestAuth }, testInfo) => {
      const { savedObjects, importExport } = kbnClient;
      const dataView = await savedObjects.create({
        space,
        type: 'index-pattern',
        overwrite: false,
        attributes: { title: 'hosts-*' },
      });
      const { state, reference } = createLegacyInlinePanel(dataView.id);
      const panel = {
        type: 'discover_session',
        panelIndex: 'panel',
        gridData: { x: 0, y: 0, w: 24, h: 14, i: 'panel' },
        embeddableConfig: state,
      };
      const dashboard = await savedObjects.create({
        space,
        type: 'dashboard',
        overwrite: false,
        attributes: {
          title: 'Legacy dashboard',
          kibanaSavedObjectMeta: { searchSourceJSON: '{}' },
          panelsJSON: JSON.stringify([panel]),
        },
        references: [{ ...reference, name: `panel:${reference.name}` }],
      });

      const { apiKeyHeader } = await requestAuth.getApiKeyForPrivilegedUser();
      const headers = {
        ...BASE_HEADERS,
        ...apiKeyHeader,
        'elastic-api-version': DASHBOARD_API_VERSION,
      };
      const path = `s/${space}/${DASHBOARD_API_PATH}`;
      const source = await apiClient.get(`${path}/${dashboard.id}`, {
        headers,
        responseType: 'json',
      });
      expect(source).toHaveStatusCode(200);
      expect(source.body.warnings).toBeUndefined();
      const [tab] = source.body.data.panels[0].config.tabs;
      expect(tab.data_source).toMatchObject({ type: 'data_view_spec', index_pattern: 'logs-*' });
      const [inline, external] = tab.filters;
      expect(inline.data_view_id).toBeUndefined();
      expect(external.data_view_id).toBe(dataView.id);

      const saved = await apiClient.put(`${path}/${dashboard.id}`, {
        headers,
        body: source.body.data,
        responseType: 'json',
      });
      expect(saved).toHaveStatusCode(200);

      const archive = testInfo.outputPath('dashboard.json');
      await importExport.save(archive, { space, types: ['dashboard'] });
      const { successResults } = await importExport.load(archive, { space, createNewCopies: true });
      const copies = (successResults ?? []) as SavedObjectsImportSuccess[];
      const dashboardId = copies.find(
        ({ type, id }) => type === dashboard.type && id === dashboard.id
      )?.destinationId;
      const dataViewId = copies.find(
        ({ type, id }) => type === dataView.type && id === dataView.id
      )?.destinationId;
      if (!dashboardId || !dataViewId) {
        throw new Error('Expected new IDs for the imported dashboard and data view');
      }

      const copy = await savedObjects.get<{ panelsJSON: string }>({
        space,
        type: 'dashboard',
        id: dashboardId,
      });
      expect(copy.attributes.panelsJSON).not.toContain('searchSourceJSON');
      expect(copy.references).toStrictEqual([
        { name: 'panel:tabs[0].filters[1].data_view_id', type: 'index-pattern', id: dataViewId },
      ]);

      const imported = await apiClient.get(`${path}/${copy.id}`, {
        headers,
        responseType: 'json',
      });
      expect(imported).toHaveStatusCode(200);
      expect(imported.body.warnings).toBeUndefined();
      expect(imported.body.data.panels[0].config.tabs).toStrictEqual([
        { ...tab, filters: [inline, { ...external, data_view_id: dataViewId }] },
      ]);
    }
  );
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { expect } from '@kbn/scout/api';
import { tags } from '@kbn/scout';
import { apiTest, testData } from '../fixtures';

apiTest.describe('Maps - search maps', { tag: [...tags.stateful.classic] }, () => {
  let editorCookieHeader: Record<string, string>;
  const createdMapIds: string[] = [];
  // Unique per run (alphanumeric so it is a single search term) so results never collide with
  // other maps in the default space, including leftovers from interrupted runs.
  const runToken = `run${randomUUID().replace(/-/g, '')}`;
  const roadsTitle = `${runToken} roads map`;
  const riversTitle = `${runToken} rivers map`;

  apiTest.beforeAll(async ({ samlAuth, kbnClient }) => {
    editorCookieHeader = (await samlAuth.asInteractiveUser('editor')).cookieHeader;
    for (const title of [roadsTitle, riversTitle]) {
      const { id } = await kbnClient.savedObjects.create({
        type: 'map',
        overwrite: false,
        attributes: {
          title,
          description: `${title} description`,
          layerListJSON: '[]',
          mapStateJSON: '{}',
          uiStateJSON: '{}',
        },
      });
      createdMapIds.push(id);
    }
  });

  apiTest.afterAll(async ({ kbnClient }) => {
    await Promise.all(
      createdMapIds.map((id) => kbnClient.savedObjects.delete({ type: 'map', id }))
    );
  });

  apiTest('should return 200 and the maps matching the query', async ({ apiClient }) => {
    const response = await apiClient.get(`${testData.MAPS_API_PATH}?query=${runToken}+roads*`, {
      headers: { ...testData.INTERNAL_HEADERS, ...editorCookieHeader },
    });
    expect(response).toHaveStatusCode(200);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0].data.title).toBe(roadsTitle);
    expect(response.body.meta.total).toBe(1);
  });

  apiTest('should paginate results', async ({ apiClient }) => {
    const response = await apiClient.get(
      `${testData.MAPS_API_PATH}?query=${runToken}*&per_page=1`,
      { headers: { ...testData.INTERNAL_HEADERS, ...editorCookieHeader } }
    );
    expect(response).toHaveStatusCode(200);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.meta).toMatchObject({ per_page: 1, total: 2 });
  });

  apiTest('should return 400 for an unknown query parameter', async ({ apiClient }) => {
    const response = await apiClient.get(`${testData.MAPS_API_PATH}?unknown=param`, {
      headers: { ...testData.INTERNAL_HEADERS, ...editorCookieHeader },
    });
    expect(response).toHaveStatusCode(400);
  });
});

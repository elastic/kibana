/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import { tags } from '@kbn/scout';
import { apiTest, testData } from '../fixtures';

apiTest.describe('Maps - delete map', { tag: [...tags.stateful.classic] }, () => {
  let editorCookieHeader: Record<string, string>;
  let viewerCookieHeader: Record<string, string>;

  apiTest.beforeAll(async ({ samlAuth }) => {
    editorCookieHeader = (await samlAuth.asInteractiveUser('editor')).cookieHeader;
    viewerCookieHeader = (await samlAuth.asInteractiveUser('viewer')).cookieHeader;
  });

  const createMap = async (apiClient: any) => {
    const response = await apiClient.post('api/saved_objects/map', {
      headers: { 'kbn-xsrf': 'scout', ...editorCookieHeader },
      body: {
        attributes: {
          title: 'Map for delete tests',
          layerListJSON: '[]',
          mapStateJSON: '{}',
          uiStateJSON: '{}',
        },
      },
    });
    expect(response).toHaveStatusCode(200);
    return response.body.id as string;
  };

  apiTest('should return 204 and delete the map', async ({ apiClient }) => {
    const mapId = await createMap(apiClient);
    const response = await apiClient.delete(`${testData.MAPS_API_PATH}/${mapId}`, {
      headers: { ...testData.INTERNAL_HEADERS, ...editorCookieHeader },
    });
    expect(response).toHaveStatusCode(204);

    const getResponse = await apiClient.get(`${testData.MAPS_API_PATH}/${mapId}`, {
      headers: { ...testData.INTERNAL_HEADERS, ...editorCookieHeader },
    });
    expect(getResponse).toHaveStatusCode(404);
  });

  apiTest('should return 404 for a non-existing map', async ({ apiClient }) => {
    const response = await apiClient.delete(`${testData.MAPS_API_PATH}/does-not-exist`, {
      headers: { ...testData.INTERNAL_HEADERS, ...editorCookieHeader },
    });
    expect(response).toHaveStatusCode(404);
    expect(response.body.message).toBe('A map with ID [does-not-exist] was not found.');
  });

  apiTest('should return 403 for a user without write access', async ({ apiClient, kbnClient }) => {
    const mapId = await createMap(apiClient);
    const response = await apiClient.delete(`${testData.MAPS_API_PATH}/${mapId}`, {
      headers: { ...testData.INTERNAL_HEADERS, ...viewerCookieHeader },
    });
    expect(response).toHaveStatusCode(403);
    await kbnClient.savedObjects.delete({ type: 'map', id: mapId });
  });
});

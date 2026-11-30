/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import { tags } from '@kbn/scout';
import { apiTest, testData } from '../fixtures';

apiTest.describe('Maps - read route', { tag: [...tags.stateful.classic] }, () => {
  let editorCookieHeader: Record<string, string>;
  let viewerCookieHeader: Record<string, string>;
  let mapId: string;

  apiTest.beforeAll(async ({ samlAuth, kbnClient, apiClient }) => {
    await kbnClient.savedObjects.clean({ types: ['map'] });

    editorCookieHeader = (await samlAuth.asInteractiveUser('editor')).cookieHeader;
    viewerCookieHeader = (await samlAuth.asInteractiveUser('viewer')).cookieHeader;

    const response = await apiClient.post('api/saved_objects/map', {
      headers: { 'kbn-xsrf': 'scout', ...editorCookieHeader },
      body: {
        attributes: {
          title: 'Map for read tests',
          description: 'read test description',
          layerListJSON: '[]',
          mapStateJSON: JSON.stringify({ zoom: 3, center: { lat: 10, lon: 20 } }),
          uiStateJSON: JSON.stringify({ isLayerTOCOpen: false }),
        },
        references: [{ type: 'tag', id: 'tag-1', name: 'tag-ref-tag-1' }],
      },
    });
    expect(response).toHaveStatusCode(200);
    mapId = response.body.id;
  });

  apiTest.afterAll(async ({ kbnClient }) => {
    await kbnClient.savedObjects.clean({ types: ['map'] });
  });

  apiTest('should return 200 with the map state, tags and meta', async ({ apiClient }) => {
    const response = await apiClient.get(`${testData.MAPS_API_PATH}/${mapId}`, {
      headers: { ...testData.INTERNAL_HEADERS, ...viewerCookieHeader },
    });

    expect(response).toHaveStatusCode(200);
    expect(response.body.id).toBe(mapId);
    expect(response.body.data).toMatchObject({
      title: 'Map for read tests',
      description: 'read test description',
      zoom: 3,
      center: { lat: 10, lon: 20 },
      isLayerTOCOpen: false,
      tags: ['tag-1'],
    });
    expect(response.body.meta.managed).toBe(false);
    expect(response.body.meta.updated_at).toBeDefined();
  });

  apiTest('should return resolve outcome headers', async ({ apiClient }) => {
    const response = await apiClient.get(`${testData.MAPS_API_PATH}/${mapId}`, {
      headers: { ...testData.INTERNAL_HEADERS, ...viewerCookieHeader },
    });

    expect(response).toHaveStatusCode(200);
    expect(response.headers['kbn-resolve-outcome']).toBe('exactMatch');
    expect(response.headers['kbn-resolve-alias-target-id']).toBeUndefined();
  });

  apiTest('should return 404 for a non-existing map', async ({ apiClient }) => {
    const response = await apiClient.get(`${testData.MAPS_API_PATH}/does-not-exist`, {
      headers: { ...testData.INTERNAL_HEADERS, ...viewerCookieHeader },
    });

    expect(response).toHaveStatusCode(404);
    expect(response.body.message).toBe('A map with ID [does-not-exist] was not found.');
  });

  apiTest('should return 400 when the version header is missing', async ({ apiClient }) => {
    const response = await apiClient.get(`${testData.MAPS_API_PATH}/${mapId}`, {
      headers: {
        'kbn-xsrf': 'scout',
        'x-elastic-internal-origin': 'kibana',
        ...viewerCookieHeader,
      },
    });

    expect(response).toHaveStatusCode(400);
  });
});

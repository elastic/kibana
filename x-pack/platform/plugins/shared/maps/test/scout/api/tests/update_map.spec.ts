/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import { tags } from '@kbn/scout';
import type { KbnClient } from '@kbn/scout';
import { apiTest, testData } from '../fixtures';

apiTest.describe('Maps - update map', { tag: [...tags.stateful.classic] }, () => {
  let editorCookieHeader: Record<string, string>;
  let viewerCookieHeader: Record<string, string>;
  const createdMapIds: string[] = [];

  apiTest.beforeAll(async ({ samlAuth }) => {
    editorCookieHeader = (await samlAuth.asInteractiveUser('editor')).cookieHeader;
    viewerCookieHeader = (await samlAuth.asInteractiveUser('viewer')).cookieHeader;
  });

  apiTest.afterAll(async ({ kbnClient }) => {
    await Promise.all(
      createdMapIds.map((id) => kbnClient.savedObjects.delete({ type: 'map', id }))
    );
  });

  const createMap = async (kbnClient: KbnClient) => {
    const { id } = await kbnClient.savedObjects.create({
      type: 'map',
      overwrite: false,
      attributes: {
        title: 'Map for update tests',
        description: 'original description',
        layerListJSON: '[]',
        mapStateJSON: '{}',
        uiStateJSON: '{}',
      },
    });
    createdMapIds.push(id);
    return id;
  };

  apiTest('should return 200 and replace the map', async ({ apiClient, kbnClient }) => {
    const mapId = await createMap(kbnClient);
    const response = await apiClient.put(`${testData.MAPS_API_PATH}/${mapId}`, {
      headers: { ...testData.INTERNAL_HEADERS, ...editorCookieHeader },
      body: { title: 'Updated map', zoom: 4, center: { lat: 1, lon: 2 }, tags: ['tag-1'] },
    });
    expect(response).toHaveStatusCode(200);
    expect(response.body.id).toBe(mapId);
    expect(response.body.data).toMatchObject({
      title: 'Updated map',
      zoom: 4,
      center: { lat: 1, lon: 2 },
      tags: ['tag-1'],
    });
    // attributes are fully replaced
    expect(response.body.data.description).toBeUndefined();

    const getResponse = await apiClient.get(`${testData.MAPS_API_PATH}/${mapId}`, {
      headers: { ...testData.INTERNAL_HEADERS, ...editorCookieHeader },
    });
    expect(getResponse).toHaveStatusCode(200);
    expect(getResponse.body.data.title).toBe('Updated map');
  });

  apiTest('should return 400 when title is missing', async ({ apiClient, kbnClient }) => {
    const mapId = await createMap(kbnClient);
    const response = await apiClient.put(`${testData.MAPS_API_PATH}/${mapId}`, {
      headers: { ...testData.INTERNAL_HEADERS, ...editorCookieHeader },
      body: { description: 'no title' },
    });
    expect(response).toHaveStatusCode(400);
  });

  apiTest('should return 403 for a user without write access', async ({ apiClient, kbnClient }) => {
    const mapId = await createMap(kbnClient);
    const response = await apiClient.put(`${testData.MAPS_API_PATH}/${mapId}`, {
      headers: { ...testData.INTERNAL_HEADERS, ...viewerCookieHeader },
      body: { title: 'Forbidden update' },
    });
    expect(response).toHaveStatusCode(403);
  });

  apiTest('should return 404 for a non-existing map', async ({ apiClient }) => {
    const response = await apiClient.put(`${testData.MAPS_API_PATH}/does-not-exist`, {
      headers: { ...testData.INTERNAL_HEADERS, ...editorCookieHeader },
      body: { title: 'Missing map' },
    });
    expect(response).toHaveStatusCode(404);
    expect(response.body.message).toBe('A map with ID [does-not-exist] was not found.');
  });
});

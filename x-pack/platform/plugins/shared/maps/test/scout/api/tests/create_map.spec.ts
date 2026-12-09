/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import { tags } from '@kbn/scout';
import { apiTest, testData } from '../fixtures';

apiTest.describe('Maps - create map', { tag: [...tags.stateful.classic] }, () => {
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

  apiTest('should return 201 and create a map with tags', async ({ apiClient }) => {
    const response = await apiClient.post(testData.MAPS_API_PATH, {
      headers: { ...testData.INTERNAL_HEADERS, ...editorCookieHeader },
      body: {
        title: 'Map for create tests',
        description: 'create test description',
        zoom: 3,
        center: { lat: 10, lon: 20 },
        tags: ['tag-1'],
      },
    });
    expect(response).toHaveStatusCode(201);
    createdMapIds.push(response.body.id);
    expect(response.body.data).toMatchObject({
      title: 'Map for create tests',
      description: 'create test description',
      zoom: 3,
      center: { lat: 10, lon: 20 },
      tags: ['tag-1'],
    });
    expect(response.body.meta.managed).toBe(false);

    const getResponse = await apiClient.get(`${testData.MAPS_API_PATH}/${response.body.id}`, {
      headers: { ...testData.INTERNAL_HEADERS, ...editorCookieHeader },
    });
    expect(getResponse).toHaveStatusCode(200);
    expect(getResponse.body.data.title).toBe('Map for create tests');
  });

  apiTest('should return 400 when title is missing', async ({ apiClient }) => {
    const response = await apiClient.post(testData.MAPS_API_PATH, {
      headers: { ...testData.INTERNAL_HEADERS, ...editorCookieHeader },
      body: { description: 'no title' },
    });
    expect(response).toHaveStatusCode(400);
  });

  apiTest('should return 403 for a user without write access', async ({ apiClient }) => {
    const response = await apiClient.post(testData.MAPS_API_PATH, {
      headers: { ...testData.INTERNAL_HEADERS, ...viewerCookieHeader },
      body: { title: 'Forbidden map' },
    });
    expect(response).toHaveStatusCode(403);
  });
});

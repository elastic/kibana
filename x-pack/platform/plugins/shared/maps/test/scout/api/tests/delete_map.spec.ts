/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { expect } from '@kbn/scout/api';
import { tags } from '@kbn/scout';
import type { KbnClient } from '@kbn/scout';
import { apiTest, testData } from '../fixtures';

apiTest.describe('Maps - delete map', { tag: [...tags.stateful.classic] }, () => {
  let editorCookieHeader: Record<string, string>;

  apiTest.beforeAll(async ({ samlAuth }) => {
    editorCookieHeader = (await samlAuth.asInteractiveUser('editor')).cookieHeader;
  });

  const createdMapIds: string[] = [];
  const createdSpaceIds: string[] = [];

  apiTest.afterEach(async ({ apiServices, kbnClient }) => {
    // Deleting a space also removes the maps it contains.
    const spaceIds = createdSpaceIds.splice(0);
    await Promise.all(spaceIds.map((spaceId) => apiServices.spaces.delete(spaceId)));

    const ids = createdMapIds.splice(0);
    await Promise.all(
      ids.map(async (id) => {
        try {
          await kbnClient.savedObjects.delete({ type: 'map', id });
        } catch (error) {
          // Tolerate only a confirmed not-found (map already deleted by the test)
          if ((error as { status?: number }).status !== 404) {
            throw error;
          }
        }
      })
    );
  });

  const createMap = async (kbnClient: KbnClient) => {
    const { id } = await kbnClient.savedObjects.create({
      type: 'map',
      overwrite: false,
      attributes: {
        title: 'Map for delete tests',
        layerListJSON: '[]',
        mapStateJSON: '{}',
        uiStateJSON: '{}',
      },
    });
    createdMapIds.push(id);
    return id;
  };

  apiTest('should return 204 and delete the map', async ({ apiClient, kbnClient }) => {
    const mapId = await createMap(kbnClient);
    const response = await apiClient.delete(`${testData.MAPS_API_PATH}/${mapId}`, {
      headers: { ...testData.INTERNAL_HEADERS, ...editorCookieHeader },
    });
    expect(response).toHaveStatusCode(204);

    const getResponse = await apiClient.get(`${testData.MAPS_API_PATH}/${mapId}`, {
      headers: { ...testData.INTERNAL_HEADERS, ...editorCookieHeader },
    });
    expect(getResponse).toHaveStatusCode(404);

    // Deletion is verified, so skip the afterEach cleanup (deleting a missing map retries on 404).
    createdMapIds.splice(createdMapIds.indexOf(mapId), 1);
  });

  apiTest('should return 404 for a non-existing map', async ({ apiClient }) => {
    const response = await apiClient.delete(`${testData.MAPS_API_PATH}/does-not-exist`, {
      headers: { ...testData.INTERNAL_HEADERS, ...editorCookieHeader },
    });
    expect(response).toHaveStatusCode(404);
    expect(response.body.message).toBe('A map with ID [does-not-exist] was not found.');
  });

  apiTest(
    'should return 404 and keep the map when deleting through the wrong space',
    async ({ apiClient, apiServices, kbnClient }) => {
      const spaceId = `maps-delete-${randomUUID()}`;
      // Register before creating so afterEach cleans up even if setup only partially succeeds.
      createdSpaceIds.push(spaceId);
      await apiServices.spaces.create({ id: spaceId, name: spaceId });
      const { id: mapId } = await kbnClient.savedObjects.create({
        type: 'map',
        overwrite: false,
        space: spaceId,
        attributes: {
          title: 'Map for cross-space delete test',
          layerListJSON: '[]',
          mapStateJSON: '{}',
          uiStateJSON: '{}',
        },
      });

      // The map lives in `spaceId`; this request targets the default space.
      const response = await apiClient.delete(`${testData.MAPS_API_PATH}/${mapId}`, {
        headers: { ...testData.INTERNAL_HEADERS, ...editorCookieHeader },
      });
      expect(response).toHaveStatusCode(404);

      const getResponse = await apiClient.get(`s/${spaceId}/${testData.MAPS_API_PATH}/${mapId}`, {
        headers: { ...testData.INTERNAL_HEADERS, ...editorCookieHeader },
      });
      expect(getResponse).toHaveStatusCode(200);
    }
  );

  apiTest(
    'should return 403 for a user without write access',
    async ({ apiClient, kbnClient, samlAuth }) => {
      const { cookieHeader: viewerCookieHeader } = await samlAuth.asInteractiveUser('viewer');
      const mapId = await createMap(kbnClient);
      const response = await apiClient.delete(`${testData.MAPS_API_PATH}/${mapId}`, {
        headers: { ...testData.INTERNAL_HEADERS, ...viewerCookieHeader },
      });
      expect(response).toHaveStatusCode(403);
    }
  );
});

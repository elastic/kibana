/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import {
  ALERTING_V2_ALERTS_READ_ROLE,
  apiTest,
  buildExternalSourceAttributes,
  getListExternalSourcesUrl,
  MAX_PER_PAGE,
  NO_ACCESS_ROLE,
  testData,
} from '../fixtures';

const getIds = ({ items }: { items: Array<{ id: string }> }): string[] => items.map(({ id }) => id);

// The external sources are seeded as raw saved objects through `system_indices_superuser`, which
// MKI does not have, until the external source write API exists.
const OTHER_SPACE_ID = 'external-source-list-other';

apiTest.describe('List external sources API', { tag: testData.API_ENGINE_NON_MKI_TAG }, () => {
  let readerHeaders: Record<string, string>;

  apiTest.beforeAll(async ({ samlAuth, apiServices }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser(ALERTING_V2_ALERTS_READ_ROLE);
    readerHeaders = { ...cookieHeader, ...testData.COMMON_HEADERS };

    await apiServices.spaces.delete(OTHER_SPACE_ID);
    await apiServices.spaces.create({ id: OTHER_SPACE_ID, name: OTHER_SPACE_ID });

    const { externalSourceSavedObject } = apiServices.alertingV2;
    await externalSourceSavedObject.cleanUp();
    await externalSourceSavedObject.create({
      id: 'scout-source-alpha',
      attributes: buildExternalSourceAttributes({
        metadata: { name: 'Alpha production', routing_tags: ['scout'] },
        connector_id: 'scout-connector-alpha',
      }),
    });
    await externalSourceSavedObject.create({
      id: 'scout-source-bravo',
      // The stored connector id disagrees with the reference, as it can after a copy to space.
      attributes: buildExternalSourceAttributes({
        metadata: { name: 'Bravo staging', description: 'Staging account' },
        connector_id: 'scout-connector-bravo-stale',
      }),
      references: [{ name: 'connector', type: 'action', id: 'scout-connector-bravo' }],
    });
    await externalSourceSavedObject.create({
      id: 'scout-source-charlie',
      attributes: buildExternalSourceAttributes({
        kind: 'signal',
        metadata: { name: 'Charlie signals' },
        connector_id: 'scout-connector-charlie',
      }),
    });
    // Not listed anywhere: its type is not supported.
    await externalSourceSavedObject.create({
      id: 'scout-source-unsupported',
      attributes: buildExternalSourceAttributes({
        type: 'unsupported',
        metadata: { name: 'Delta unsupported' },
      }),
    });
    // Only listed in the other space. Echo shares alpha's connector.
    await externalSourceSavedObject.create({
      id: 'scout-source-echo',
      attributes: buildExternalSourceAttributes({
        metadata: { name: 'Echo other space' },
        connector_id: 'scout-connector-alpha',
      }),
      spaceId: OTHER_SPACE_ID,
    });
    await externalSourceSavedObject.create({
      id: 'scout-source-foxtrot',
      attributes: buildExternalSourceAttributes({
        metadata: { name: 'Foxtrot other space' },
        connector_id: 'scout-connector-foxtrot',
      }),
      spaceId: OTHER_SPACE_ID,
    });
  });

  apiTest.afterAll(async ({ apiServices }) => {
    await apiServices.alertingV2.externalSourceSavedObject.cleanUp();
    await apiServices.spaces.delete(OTHER_SPACE_ID);
  });

  apiTest(
    'should return the supported external sources in the current space with default pagination',
    async ({ apiClient }) => {
      const response = await apiClient.get(getListExternalSourcesUrl(), {
        headers: readerHeaders,
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toMatchObject({ total: 3, page: 1, per_page: 20 });
      expect(getIds(response.body)).toStrictEqual([
        'scout-source-alpha',
        'scout-source-bravo',
        'scout-source-charlie',
      ]);
    }
  );

  apiTest(
    'space: should list only the external sources in the non-default space in the URL',
    async ({ apiClient }) => {
      const response = await apiClient.get(getListExternalSourcesUrl(undefined, OTHER_SPACE_ID), {
        headers: readerHeaders,
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toMatchObject({ total: 2, page: 1, per_page: 20 });
      expect(
        response.body.items.map(({ id, metadata }: { id: string; metadata: { name: string } }) => ({
          id,
          name: metadata.name,
        }))
      ).toStrictEqual([
        { id: 'scout-source-echo', name: 'Echo other space' },
        { id: 'scout-source-foxtrot', name: 'Foxtrot other space' },
      ]);
    }
  );

  apiTest(
    'space isolation: should filter by connector id within the space in the URL',
    async ({ apiClient }) => {
      const fromDefault = await apiClient.get(
        getListExternalSourcesUrl({ connector_id: 'scout-connector-alpha' }),
        { headers: readerHeaders }
      );
      const fromOther = await apiClient.get(
        getListExternalSourcesUrl({ connector_id: 'scout-connector-alpha' }, OTHER_SPACE_ID),
        { headers: readerHeaders }
      );

      expect(fromDefault).toHaveStatusCode(200);
      expect(getIds(fromDefault.body)).toStrictEqual(['scout-source-alpha']);
      expect(fromOther).toHaveStatusCode(200);
      expect(getIds(fromOther.body)).toStrictEqual(['scout-source-echo']);
    }
  );

  apiTest('space isolation: should only search the space in the URL', async ({ apiClient }) => {
    const response = await apiClient.get(
      getListExternalSourcesUrl({ search: 'Alpha' }, OTHER_SPACE_ID),
      { headers: readerHeaders }
    );

    expect(response).toHaveStatusCode(200);
    expect(response.body.total).toBe(0);
  });

  apiTest(
    'should return and filter by the connector reference id, not the stored connector id, when they differ',
    async ({ apiClient }) => {
      const all = await apiClient.get(getListExternalSourcesUrl(), { headers: readerHeaders });
      const byReference = await apiClient.get(
        getListExternalSourcesUrl({ connector_id: 'scout-connector-bravo' }),
        { headers: readerHeaders }
      );
      const byStoredId = await apiClient.get(
        getListExternalSourcesUrl({ connector_id: 'scout-connector-bravo-stale' }),
        { headers: readerHeaders }
      );

      expect(all).toHaveStatusCode(200);
      expect(
        all.body.items.find(({ id }: { id: string }) => id === 'scout-source-bravo').connector_id
      ).toBe('scout-connector-bravo');
      expect(getIds(byReference.body)).toStrictEqual(['scout-source-bravo']);
      expect(byStoredId.body.total).toBe(0);
    }
  );

  apiTest('should paginate and sort by name', async ({ apiClient }) => {
    const response = await apiClient.get(
      getListExternalSourcesUrl({ per_page: 2, page: 2, sort_field: 'name', sort_order: 'asc' }),
      { headers: readerHeaders }
    );

    expect(response).toHaveStatusCode(200);
    expect(response.body).toMatchObject({ total: 3, page: 2, per_page: 2 });
    expect(getIds(response.body)).toStrictEqual(['scout-source-charlie']);
  });

  apiTest('should sort by kind in descending order', async ({ apiClient }) => {
    const response = await apiClient.get(
      getListExternalSourcesUrl({ sort_field: 'kind', sort_order: 'desc' }),
      { headers: readerHeaders }
    );

    expect(response).toHaveStatusCode(200);
    expect(getIds(response.body)[0]).toBe('scout-source-charlie');
  });

  apiTest('should filter by type', async ({ apiClient }) => {
    const response = await apiClient.get(getListExternalSourcesUrl({ type: 'datadog' }), {
      headers: readerHeaders,
    });

    expect(response).toHaveStatusCode(200);
    expect(response.body.total).toBe(3);
  });

  apiTest('should search names and descriptions', async ({ apiClient }) => {
    const byName = await apiClient.get(getListExternalSourcesUrl({ search: 'Alpha' }), {
      headers: readerHeaders,
    });
    expect(byName).toHaveStatusCode(200);
    expect(getIds(byName.body)).toStrictEqual(['scout-source-alpha']);

    const byDescription = await apiClient.get(getListExternalSourcesUrl({ search: 'account' }), {
      headers: readerHeaders,
    });
    expect(byDescription).toHaveStatusCode(200);
    expect(getIds(byDescription.body)).toStrictEqual(['scout-source-bravo']);
  });

  apiTest('should return 400 for an unsupported type filter', async ({ apiClient }) => {
    const response = await apiClient.get(getListExternalSourcesUrl({ type: 'unsupported' }), {
      headers: readerHeaders,
    });

    expect(response).toHaveStatusCode(400);
  });

  apiTest('should return 400 when per_page is above the maximum', async ({ apiClient }) => {
    const response = await apiClient.get(
      getListExternalSourcesUrl({ per_page: MAX_PER_PAGE + 1 }),
      {
        headers: readerHeaders,
      }
    );

    expect(response).toHaveStatusCode(400);
  });

  apiTest('should return 400 when the page is past the result window', async ({ apiClient }) => {
    const response = await apiClient.get(getListExternalSourcesUrl({ page: 101, per_page: 100 }), {
      headers: readerHeaders,
    });

    expect(response).toHaveStatusCode(400);
  });

  apiTest(
    'authorization: should return 403 for a user without alerting_v2 privileges',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(NO_ACCESS_ROLE);

      const response = await apiClient.get(getListExternalSourcesUrl(), {
        headers: { ...cookieHeader, ...testData.COMMON_HEADERS },
      });

      expect(response).toHaveStatusCode(403);
    }
  );
});

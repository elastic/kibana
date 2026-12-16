/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import { ID_MAX_LENGTH } from '@kbn/alerting-v2-schemas';
import {
  ALERTING_V2_ALERTS_ALL_ROLE,
  ALERTING_V2_ALERTS_READ_ROLE,
  apiTest,
  buildCreateExternalSourceData,
  getExternalSourceUrl,
  NO_ACCESS_ROLE,
  testData,
} from '../fixtures';

const OTHER_SPACE_ID = 'external-source-update-other';

apiTest.describe('Update external source API', { tag: testData.API_ENGINE_TAG }, () => {
  let writerHeaders: Record<string, string>;
  let seededConnectorId: string;

  apiTest.beforeAll(async ({ samlAuth, apiServices }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser(ALERTING_V2_ALERTS_ALL_ROLE);
    writerHeaders = { ...cookieHeader, ...testData.COMMON_HEADERS };

    await apiServices.spaces.delete(OTHER_SPACE_ID);
    await apiServices.spaces.create({ id: OTHER_SPACE_ID, name: OTHER_SPACE_ID });
  });

  apiTest.beforeEach(async ({ apiServices }) => {
    await apiServices.alertingV2.externalSources.cleanUp();
    const seeded = await apiServices.alertingV2.externalSources.create(
      buildCreateExternalSourceData({
        id: 'scout-external-source-update',
        metadata: {
          name: 'Before update',
          description: 'Original description',
          routing_tags: ['scout'],
        },
      })
    );
    seededConnectorId = seeded.connector_id;
  });

  apiTest.afterAll(async ({ apiServices }) => {
    await apiServices.alertingV2.externalSources.cleanUp();
    await apiServices.spaces.delete(OTHER_SPACE_ID);
  });

  apiTest(
    'should merge the patch, clear null fields and increment the version',
    async ({ apiClient }) => {
      const response = await apiClient.patch(getExternalSourceUrl('scout-external-source-update'), {
        headers: writerHeaders,
        body: { metadata: { name: 'After update', description: null } },
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toMatchObject({
        id: 'scout-external-source-update',
        kind: 'alert',
        metadata: { name: 'After update', routing_tags: ['scout'] },
        connector_id: seededConnectorId,
        version: 2,
      });
      expect(response.body.metadata.description).toBeUndefined();
    }
  );

  apiTest(
    'should disable and re-enable an external source, and keep the state across other updates',
    async ({ apiClient }) => {
      const url = getExternalSourceUrl('scout-external-source-update');

      const disabled = await apiClient.patch(url, {
        headers: writerHeaders,
        body: { enabled: false },
      });
      expect(disabled).toHaveStatusCode(200);
      expect(disabled.body.enabled).toBe(false);

      const renamed = await apiClient.patch(url, {
        headers: writerHeaders,
        body: { metadata: { name: 'Renamed while disabled' } },
      });
      expect(renamed).toHaveStatusCode(200);
      expect(renamed.body.enabled).toBe(false);

      const enabled = await apiClient.patch(url, {
        headers: writerHeaders,
        body: { enabled: true },
      });
      expect(enabled).toHaveStatusCode(200);
      expect(enabled.body.enabled).toBe(true);
    }
  );

  apiTest('should return 400 when clearing enabled with null', async ({ apiClient }) => {
    const response = await apiClient.patch(getExternalSourceUrl('scout-external-source-update'), {
      headers: writerHeaders,
      body: { enabled: null },
    });

    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest('should return 400 when changing the connector id', async ({ apiClient }) => {
    const response = await apiClient.patch(getExternalSourceUrl('scout-external-source-update'), {
      headers: writerHeaders,
      body: { connector_id: 'another-connector' },
    });

    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest('should return 400 when sending a type', async ({ apiClient }) => {
    const response = await apiClient.patch(getExternalSourceUrl('scout-external-source-update'), {
      headers: writerHeaders,
      body: { type: 'datadog' },
    });

    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest('should return 400 when sending a kind', async ({ apiClient }) => {
    const response = await apiClient.patch(getExternalSourceUrl('scout-external-source-update'), {
      headers: writerHeaders,
      body: { kind: 'signal' },
    });

    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest(
    'should return 400 when adding routing tags to a signal external source',
    async ({ apiClient, apiServices }) => {
      await apiServices.alertingV2.externalSources.create(
        buildCreateExternalSourceData({
          id: 'scout-external-source-update-signal',
          kind: 'signal',
          metadata: { name: 'Signal source' },
        })
      );

      const response = await apiClient.patch(
        getExternalSourceUrl('scout-external-source-update-signal'),
        {
          headers: writerHeaders,
          body: { metadata: { routing_tags: ['scout'] } },
        }
      );

      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('INVALID_EXTERNAL_SOURCE_DATA');
    }
  );

  apiTest('should return 404 when no external source has that id', async ({ apiClient }) => {
    const response = await apiClient.patch(getExternalSourceUrl('does-not-exist'), {
      headers: writerHeaders,
      body: { metadata: { name: 'Nope' } },
    });

    expect(response).toHaveStatusCode(404);
    expect(response.body.code).toBe('EXTERNAL_SOURCE_NOT_FOUND');
  });

  apiTest('should return 400 for an invalid id', async ({ apiClient }) => {
    const response = await apiClient.patch(getExternalSourceUrl('a'.repeat(ID_MAX_LENGTH + 1)), {
      headers: writerHeaders,
      body: { metadata: { name: 'Nope' } },
    });

    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest(
    'space: should update an external source in the non-default space in the URL',
    async ({ apiClient, apiServices }) => {
      await apiServices.alertingV2.externalSources.create(
        buildCreateExternalSourceData({
          id: 'scout-external-source-update-other-space',
          metadata: { name: 'Other space before' },
        }),
        { spaceId: OTHER_SPACE_ID }
      );

      const inDefault = await apiClient.patch(
        getExternalSourceUrl('scout-external-source-update-other-space'),
        {
          headers: writerHeaders,
          body: { metadata: { name: 'Wrong space' } },
        }
      );
      const inSpace = await apiClient.patch(
        getExternalSourceUrl('scout-external-source-update-other-space', OTHER_SPACE_ID),
        { headers: writerHeaders, body: { metadata: { name: 'Other space after' } } }
      );

      expect(inDefault).toHaveStatusCode(404);
      expect(inSpace).toHaveStatusCode(200);
      expect(inSpace.body).toMatchObject({
        id: 'scout-external-source-update-other-space',
        metadata: { name: 'Other space after' },
        version: 2,
      });
    }
  );

  apiTest(
    'authorization: should return 403 for a user with read-only alerts privileges',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(ALERTING_V2_ALERTS_READ_ROLE);

      const response = await apiClient.patch(getExternalSourceUrl('scout-external-source-update'), {
        headers: { ...cookieHeader, ...testData.COMMON_HEADERS },
        body: { metadata: { name: 'Not allowed' } },
      });

      expect(response).toHaveStatusCode(403);
    }
  );

  apiTest(
    'authorization: should return 403 for a user without alerting_v2 privileges',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(NO_ACCESS_ROLE);

      const response = await apiClient.patch(getExternalSourceUrl('scout-external-source-update'), {
        headers: { ...cookieHeader, ...testData.COMMON_HEADERS },
        body: { metadata: { name: 'Not allowed' } },
      });

      expect(response).toHaveStatusCode(403);
    }
  );
});

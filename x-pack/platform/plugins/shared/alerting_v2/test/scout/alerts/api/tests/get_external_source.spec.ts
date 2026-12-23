/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import { ID_MAX_LENGTH } from '@kbn/alerting-v2-schemas';
import {
  ALERTING_V2_ALERTS_READ_ROLE,
  apiTest,
  buildExternalSourceAttributes,
  getExternalSourceUrl,
  NO_ACCESS_ROLE,
  testData,
} from '../fixtures';

// The external sources are seeded as raw saved objects through `system_indices_superuser`, which
// MKI does not have, until the external source write API exists.
const OTHER_SPACE_ID = 'external-source-get-other';

apiTest.describe('Get external source API', { tag: testData.API_ENGINE_NON_MKI_TAG }, () => {
  let readerHeaders: Record<string, string>;

  apiTest.beforeAll(async ({ samlAuth, apiServices }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser(ALERTING_V2_ALERTS_READ_ROLE);
    readerHeaders = { ...cookieHeader, ...testData.COMMON_HEADERS };

    await apiServices.spaces.delete(OTHER_SPACE_ID);
    await apiServices.spaces.create({ id: OTHER_SPACE_ID, name: OTHER_SPACE_ID });
  });

  apiTest.beforeEach(async ({ apiServices }) => {
    await apiServices.alertingV2.externalSourceSavedObject.cleanUp();
  });

  apiTest.afterAll(async ({ apiServices }) => {
    await apiServices.alertingV2.externalSourceSavedObject.cleanUp();
    await apiServices.spaces.delete(OTHER_SPACE_ID);
  });

  apiTest(
    'should return the external source to a user with read-only alerts privileges',
    async ({ apiClient, apiServices }) => {
      await apiServices.alertingV2.externalSourceSavedObject.create({
        id: 'scout-source-get',
        attributes: buildExternalSourceAttributes({
          metadata: {
            name: 'Datadog production',
            description: 'Alerts from the production Datadog account',
            tags: ['production'],
            routing_tags: ['team-a'],
          },
          connector_id: 'scout-connector-get',
          version: 2,
          createdBy: { profile_uid: 'u_creator' },
          updatedBy: { profile_uid: 'u_updater' },
          updatedAt: '2026-01-02T00:00:00.000Z',
        }),
      });

      const response = await apiClient.get(getExternalSourceUrl('scout-source-get'), {
        headers: readerHeaders,
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual({
        id: 'scout-source-get',
        type: 'datadog',
        kind: 'alert',
        enabled: true,
        metadata: {
          name: 'Datadog production',
          description: 'Alerts from the production Datadog account',
          tags: ['production'],
          routing_tags: ['team-a'],
        },
        connector_id: 'scout-connector-get',
        version: 2,
        created_by: { profile_uid: 'u_creator' },
        created_at: '2026-01-01T00:00:00.000Z',
        updated_by: { profile_uid: 'u_updater' },
        updated_at: '2026-01-02T00:00:00.000Z',
      });
    }
  );

  apiTest(
    'should return the connector reference id, not the stored connector id, when they differ',
    async ({ apiClient, apiServices }) => {
      // A copy to another space regenerates the connector id in the reference but not in the
      // attribute, so the two can disagree.
      await apiServices.alertingV2.externalSourceSavedObject.create({
        id: 'scout-source-copied',
        attributes: buildExternalSourceAttributes({ connector_id: 'connector-before-copy' }),
        references: [{ name: 'connector', type: 'action', id: 'connector-after-copy' }],
      });

      const response = await apiClient.get(getExternalSourceUrl('scout-source-copied'), {
        headers: readerHeaders,
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body.connector_id).toBe('connector-after-copy');
    }
  );

  apiTest(
    'should fall back to the stored connector id when the reference is missing',
    async ({ apiClient, apiServices }) => {
      await apiServices.alertingV2.externalSourceSavedObject.create({
        id: 'scout-source-no-reference',
        attributes: buildExternalSourceAttributes({ connector_id: 'scout-connector-stored' }),
        references: [],
      });

      const response = await apiClient.get(getExternalSourceUrl('scout-source-no-reference'), {
        headers: readerHeaders,
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body.connector_id).toBe('scout-connector-stored');
    }
  );

  apiTest('should return 404 when no external source has that id', async ({ apiClient }) => {
    const response = await apiClient.get(getExternalSourceUrl('does-not-exist'), {
      headers: readerHeaders,
    });

    expect(response).toHaveStatusCode(404);
    expect(response.body.code).toBe('EXTERNAL_SOURCE_NOT_FOUND');
  });

  apiTest(
    'should return 404 for an external source of a type this Kibana does not support',
    async ({ apiClient, apiServices }) => {
      await apiServices.alertingV2.externalSourceSavedObject.create({
        id: 'scout-source-unsupported',
        attributes: buildExternalSourceAttributes({ type: 'unsupported' }),
      });

      const response = await apiClient.get(getExternalSourceUrl('scout-source-unsupported'), {
        headers: readerHeaders,
      });

      expect(response).toHaveStatusCode(404);
      expect(response.body.code).toBe('EXTERNAL_SOURCE_NOT_FOUND');
    }
  );

  apiTest(
    'space: should return an external source from the non-default space in the URL',
    async ({ apiClient, apiServices }) => {
      await apiServices.alertingV2.externalSourceSavedObject.create({
        id: 'scout-source-other-space',
        attributes: buildExternalSourceAttributes({
          metadata: { name: 'Other space source' },
          connector_id: 'scout-connector-other',
        }),
        spaceId: OTHER_SPACE_ID,
      });

      const response = await apiClient.get(
        getExternalSourceUrl('scout-source-other-space', OTHER_SPACE_ID),
        { headers: readerHeaders }
      );

      expect(response).toHaveStatusCode(200);
      expect(response.body).toMatchObject({
        id: 'scout-source-other-space',
        metadata: { name: 'Other space source' },
        connector_id: 'scout-connector-other',
      });
    }
  );

  apiTest(
    'space isolation: should not find an external source from a different space',
    async ({ apiClient, apiServices }) => {
      const { externalSourceSavedObject } = apiServices.alertingV2;
      await externalSourceSavedObject.create({
        id: 'scout-source-default-only',
        attributes: buildExternalSourceAttributes(),
      });
      await externalSourceSavedObject.create({
        id: 'scout-source-other-only',
        attributes: buildExternalSourceAttributes(),
        spaceId: OTHER_SPACE_ID,
      });

      const otherFromDefault = await apiClient.get(
        getExternalSourceUrl('scout-source-other-only'),
        {
          headers: readerHeaders,
        }
      );
      const defaultFromOther = await apiClient.get(
        getExternalSourceUrl('scout-source-default-only', OTHER_SPACE_ID),
        { headers: readerHeaders }
      );

      expect(otherFromDefault).toHaveStatusCode(404);
      expect(otherFromDefault.body.code).toBe('EXTERNAL_SOURCE_NOT_FOUND');
      expect(defaultFromOther).toHaveStatusCode(404);
      expect(defaultFromOther.body.code).toBe('EXTERNAL_SOURCE_NOT_FOUND');
    }
  );

  apiTest('should return 400 for an invalid id', async ({ apiClient }) => {
    const response = await apiClient.get(getExternalSourceUrl('a'.repeat(ID_MAX_LENGTH + 1)), {
      headers: readerHeaders,
    });

    expect(response).toHaveStatusCode(400);
  });

  apiTest(
    'authorization: should return 403 for a user without alerting_v2 privileges',
    async ({ apiClient, apiServices, samlAuth }) => {
      await apiServices.alertingV2.externalSourceSavedObject.create({
        id: 'scout-source-hidden',
        attributes: buildExternalSourceAttributes(),
      });
      const { cookieHeader } = await samlAuth.asInteractiveUser(NO_ACCESS_ROLE);

      const response = await apiClient.get(getExternalSourceUrl('scout-source-hidden'), {
        headers: { ...cookieHeader, ...testData.COMMON_HEADERS },
      });

      expect(response).toHaveStatusCode(403);
    }
  );
});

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
  ALERTING_V2_ALERTS_AND_CONNECTORS_ALL_ROLE,
  ALERTING_V2_ALERTS_READ_ROLE,
  apiTest,
  buildCreateExternalSourceData,
  getConnectorUrl,
  getExternalSourceUrl,
  NO_ACCESS_ROLE,
  testData,
} from '../fixtures';

apiTest.describe('Delete external source API', { tag: testData.API_ENGINE_TAG }, () => {
  // Deleting an external source needs no connector privileges, so the delete runs without them.
  let writerHeaders: Record<string, string>;
  // Only used to read the connector that a delete keeps.
  let connectorReaderHeaders: Record<string, string>;
  let connectorId: string;

  apiTest.beforeAll(async ({ samlAuth }) => {
    const { cookieHeader: writerCookie } = await samlAuth.asInteractiveUser(
      ALERTING_V2_ALERTS_ALL_ROLE
    );
    writerHeaders = { ...writerCookie, ...testData.COMMON_HEADERS };
    const { cookieHeader: connectorReaderCookie } = await samlAuth.asInteractiveUser(
      ALERTING_V2_ALERTS_AND_CONNECTORS_ALL_ROLE
    );
    connectorReaderHeaders = { ...connectorReaderCookie, ...testData.COMMON_HEADERS };
  });

  apiTest.beforeEach(async ({ apiServices }) => {
    await apiServices.alertingV2.externalSources.cleanUp();
    ({ connector_id: connectorId } = await apiServices.alertingV2.externalSources.create(
      buildCreateExternalSourceData({ id: 'scout-external-source-delete' })
    ));
  });

  apiTest.afterAll(async ({ apiServices }) => {
    await apiServices.alertingV2.externalSources.cleanUp();
  });

  apiTest(
    'should delete the external source and keep its connector',
    async ({ apiClient, apiServices }) => {
      const response = await apiClient.delete(
        getExternalSourceUrl('scout-external-source-delete'),
        {
          headers: writerHeaders,
        }
      );

      expect(response).toHaveStatusCode(204);

      expect(
        await apiServices.alertingV2.externalSources.exists('scout-external-source-delete')
      ).toBe(false);

      const connectorResponse = await apiClient.get(getConnectorUrl(connectorId), {
        headers: connectorReaderHeaders,
      });
      expect(connectorResponse).toHaveStatusCode(200);
    }
  );

  apiTest('should return 404 when no external source has that id', async ({ apiClient }) => {
    const response = await apiClient.delete(getExternalSourceUrl('does-not-exist'), {
      headers: writerHeaders,
    });

    expect(response).toHaveStatusCode(404);
    expect(response.body.code).toBe('EXTERNAL_SOURCE_NOT_FOUND');
  });

  apiTest('should return 400 for an invalid id', async ({ apiClient }) => {
    const response = await apiClient.delete(getExternalSourceUrl('a'.repeat(ID_MAX_LENGTH + 1)), {
      headers: writerHeaders,
    });

    expect(response).toHaveStatusCode(400);
  });

  apiTest(
    'authorization: should return 403 for a user with read-only alerts privileges',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(ALERTING_V2_ALERTS_READ_ROLE);

      const response = await apiClient.delete(
        getExternalSourceUrl('scout-external-source-delete'),
        {
          headers: { ...cookieHeader, ...testData.COMMON_HEADERS },
        }
      );

      expect(response).toHaveStatusCode(403);
    }
  );

  apiTest(
    'authorization: should return 403 for a user without alerting_v2 privileges',
    async ({ apiClient, apiServices, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(NO_ACCESS_ROLE);

      const response = await apiClient.delete(
        getExternalSourceUrl('scout-external-source-delete'),
        {
          headers: { ...cookieHeader, ...testData.COMMON_HEADERS },
        }
      );

      expect(response).toHaveStatusCode(403);
      expect(
        await apiServices.alertingV2.externalSources.exists('scout-external-source-delete')
      ).toBe(true);
    }
  );
});

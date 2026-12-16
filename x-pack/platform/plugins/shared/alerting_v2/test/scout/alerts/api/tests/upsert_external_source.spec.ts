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
  buildExternalSourceAttributes,
  getConnectorUrl,
  getExternalSourceUrl,
  NO_ACCESS_ROLE,
  testData,
} from '../fixtures';

const OTHER_SPACE_ID = 'external-source-upsert-other';

const buildPutData = () => ({
  type: 'datadog',
  kind: 'alert',
  metadata: { name: 'Scout upsert external source' },
});

// The external sources are seeded as raw saved objects through `system_indices_superuser`, which
// MKI does not have.
apiTest.describe('Upsert external source API', { tag: testData.API_ENGINE_NON_MKI_TAG }, () => {
  let writerHeaders: Record<string, string>;

  apiTest.beforeAll(async ({ samlAuth, apiServices }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser(
      ALERTING_V2_ALERTS_AND_CONNECTORS_ALL_ROLE
    );
    writerHeaders = { ...cookieHeader, ...testData.COMMON_HEADERS };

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
    'should create the external source and its connector at the given id',
    async ({ apiClient }) => {
      const data = buildPutData();

      const response = await apiClient.put(getExternalSourceUrl('scout-external-source-upsert'), {
        headers: writerHeaders,
        body: data,
      });

      // The connector belongs to no saved object this suite cleans up, so delete it here.
      const connectorId = response.body.connector_id;
      try {
        expect(response).toHaveStatusCode(201);
        expect(response.body).toMatchObject({
          id: 'scout-external-source-upsert',
          type: data.type,
          kind: data.kind,
          metadata: data.metadata,
          version: 1,
        });
        expect(typeof connectorId).toBe('string');
      } finally {
        if (connectorId) {
          await apiClient.delete(getConnectorUrl(connectorId), { headers: writerHeaders });
        }
      }
    }
  );

  apiTest(
    'should replace an existing external source and keep its connector',
    async ({ apiClient, apiServices }) => {
      await apiServices.alertingV2.externalSourceSavedObject.create({
        id: 'scout-external-source-upsert',
        attributes: buildExternalSourceAttributes({
          metadata: { name: 'Before replace', description: 'Dropped on replace', tags: ['old'] },
          connector_id: 'scout-connector-upsert',
        }),
      });

      const response = await apiClient.put(getExternalSourceUrl('scout-external-source-upsert'), {
        headers: writerHeaders,
        body: { ...buildPutData(), metadata: { name: 'After replace' } },
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toMatchObject({
        id: 'scout-external-source-upsert',
        type: 'datadog',
        kind: 'alert',
        metadata: { name: 'After replace' },
        connector_id: 'scout-connector-upsert',
        version: 2,
      });
      expect(response.body.metadata.description).toBeUndefined();
    }
  );

  apiTest(
    'should return 400 when the kind differs from the stored one',
    async ({ apiClient, apiServices }) => {
      await apiServices.alertingV2.externalSourceSavedObject.create({
        id: 'scout-external-source-upsert',
        attributes: buildExternalSourceAttributes({
          kind: 'alert',
          connector_id: 'scout-connector-upsert',
        }),
      });

      const response = await apiClient.put(getExternalSourceUrl('scout-external-source-upsert'), {
        headers: writerHeaders,
        body: { ...buildPutData(), kind: 'signal', metadata: { name: 'Different kind' } },
      });

      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('INVALID_EXTERNAL_SOURCE_DATA');
    }
  );

  apiTest('should return 400 for a connector id in the body', async ({ apiClient }) => {
    const response = await apiClient.put(getExternalSourceUrl('scout-external-source-upsert'), {
      headers: writerHeaders,
      body: { ...buildPutData(), connector_id: 'some-connector' },
    });

    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest('should return 400 when the type is missing', async ({ apiClient }) => {
    const { type, ...withoutType } = buildPutData();

    const response = await apiClient.put(getExternalSourceUrl('scout-external-source-upsert'), {
      headers: writerHeaders,
      body: withoutType,
    });

    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest('should return 400 when the body has an id', async ({ apiClient }) => {
    const response = await apiClient.put(getExternalSourceUrl('scout-external-source-upsert'), {
      headers: writerHeaders,
      body: { ...buildPutData(), id: 'scout-external-source-upsert' },
    });

    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest('should return 400 for an invalid id', async ({ apiClient }) => {
    const response = await apiClient.put(getExternalSourceUrl('a'.repeat(ID_MAX_LENGTH + 1)), {
      headers: writerHeaders,
      body: buildPutData(),
    });

    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest(
    'space: should create the external source and its connector in the non-default space in the URL',
    async ({ apiClient }) => {
      const response = await apiClient.put(
        getExternalSourceUrl('scout-external-source-upsert-other-space', OTHER_SPACE_ID),
        { headers: writerHeaders, body: buildPutData() }
      );

      expect(response).toHaveStatusCode(201);
      const { id, connector_id: connectorId } = response.body;

      try {
        const sourceInSpace = await apiClient.get(getExternalSourceUrl(id, OTHER_SPACE_ID), {
          headers: writerHeaders,
        });
        const sourceInDefault = await apiClient.get(getExternalSourceUrl(id), {
          headers: writerHeaders,
        });
        const connectorInSpace = await apiClient.get(getConnectorUrl(connectorId, OTHER_SPACE_ID), {
          headers: writerHeaders,
        });
        const connectorInDefault = await apiClient.get(getConnectorUrl(connectorId), {
          headers: writerHeaders,
        });

        expect(sourceInSpace).toHaveStatusCode(200);
        expect(sourceInDefault).toHaveStatusCode(404);
        expect(connectorInSpace).toHaveStatusCode(200);
        expect(connectorInDefault).toHaveStatusCode(404);
      } finally {
        // Deleting the space removes the connector saved object but not its inbound credentials.
        await apiClient.delete(getConnectorUrl(connectorId, OTHER_SPACE_ID), {
          headers: writerHeaders,
        });
      }
    }
  );

  apiTest(
    'authorization: should return 403 for a user with read-only alerts privileges',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(ALERTING_V2_ALERTS_READ_ROLE);

      const response = await apiClient.put(getExternalSourceUrl('scout-external-source-upsert'), {
        headers: { ...cookieHeader, ...testData.COMMON_HEADERS },
        body: buildPutData(),
      });

      expect(response).toHaveStatusCode(403);
    }
  );

  apiTest(
    'authorization: should return 403 for a user without alerting_v2 privileges',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(NO_ACCESS_ROLE);

      const response = await apiClient.put(getExternalSourceUrl('scout-external-source-upsert'), {
        headers: { ...cookieHeader, ...testData.COMMON_HEADERS },
        body: buildPutData(),
      });

      expect(response).toHaveStatusCode(403);
    }
  );

  // Runs last: Scout rewrites one worker-level custom role, so this switches the role the suite's
  // other requests use.
  apiTest(
    'authorization: should return 403 and create nothing for a user without connector privileges',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(ALERTING_V2_ALERTS_ALL_ROLE);
      const headers = { ...cookieHeader, ...testData.COMMON_HEADERS };

      const response = await apiClient.put(
        getExternalSourceUrl('scout-external-source-upsert-no-connectors'),
        {
          headers,
          body: buildPutData(),
        }
      );
      const afterwards = await apiClient.get(
        getExternalSourceUrl('scout-external-source-upsert-no-connectors'),
        {
          headers,
        }
      );

      expect(response).toHaveStatusCode(403);
      expect(afterwards).toHaveStatusCode(404);
    }
  );
});

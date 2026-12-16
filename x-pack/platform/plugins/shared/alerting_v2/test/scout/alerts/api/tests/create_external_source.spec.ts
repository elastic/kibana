/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { expect } from '@kbn/scout/api';
import {
  ALERTING_V2_ALERTS_AND_CONNECTORS_ALL_ROLE,
  ALERTING_V2_ALERTS_READ_ROLE,
  ALERTING_V2_ALERTS_ALL_ROLE,
  apiTest,
  buildCreateExternalSourceData,
  getConnectorUrl,
  getConnectorsUrl,
  getExternalSourceUrl,
  getListExternalSourcesUrl,
  NO_ACCESS_ROLE,
  testData,
} from '../fixtures';

const OTHER_SPACE_ID = 'external-source-create-other';

apiTest.describe('Create external source API', { tag: testData.API_ENGINE_TAG }, () => {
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
    await apiServices.alertingV2.externalSources.cleanUp();
  });

  apiTest.afterAll(async ({ apiServices }) => {
    await apiServices.alertingV2.externalSources.cleanUp();
    await apiServices.spaces.delete(OTHER_SPACE_ID);
  });

  apiTest(
    'should create an external source and a receive-only connector for its type',
    async ({ apiClient, apiServices }) => {
      const data = buildCreateExternalSourceData();

      const response = await apiClient.post(getListExternalSourcesUrl(), {
        headers: writerHeaders,
        body: data,
      });

      expect(response).toHaveStatusCode(201);
      expect(typeof response.body.id).toBe('string');
      expect(response.body).toMatchObject({
        type: data.type,
        kind: data.kind,
        metadata: data.metadata,
        version: 1,
      });

      expect(await apiServices.alertingV2.externalSources.exists(response.body.id)).toBe(true);

      const connectorResponse = await apiClient.get(getConnectorUrl(response.body.connector_id), {
        headers: writerHeaders,
      });
      expect(connectorResponse).toHaveStatusCode(200);
      expect(connectorResponse.body).toMatchObject({
        connector_type_id: '.datadog',
        name: data.metadata.name,
        is_inbound_events_enabled: true,
        is_outbound_actions_enabled: false,
      });
    }
  );

  apiTest(
    'should create an enabled external source when enabled is omitted',
    async ({ apiClient }) => {
      const response = await apiClient.post(getListExternalSourcesUrl(), {
        headers: writerHeaders,
        body: buildCreateExternalSourceData(),
      });

      expect(response).toHaveStatusCode(201);
      expect(response.body.enabled).toBe(true);
    }
  );

  apiTest(
    'should create a disabled external source and keep inbound events on for its connector',
    async ({ apiClient }) => {
      const response = await apiClient.post(getListExternalSourcesUrl(), {
        headers: writerHeaders,
        body: buildCreateExternalSourceData({ enabled: false }),
      });

      expect(response).toHaveStatusCode(201);
      expect(response.body.enabled).toBe(false);

      const connectorResponse = await apiClient.get(getConnectorUrl(response.body.connector_id), {
        headers: writerHeaders,
      });
      expect(connectorResponse).toHaveStatusCode(200);
      expect(connectorResponse.body).toMatchObject({ is_inbound_events_enabled: true });
    }
  );

  apiTest('should return 400 for a connector id in the body', async ({ apiClient }) => {
    const response = await apiClient.post(getListExternalSourcesUrl(), {
      headers: writerHeaders,
      body: { ...buildCreateExternalSourceData(), connector_id: 'some-connector' },
    });

    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest('should create an external source with the supplied id', async ({ apiClient }) => {
    const response = await apiClient.post(getListExternalSourcesUrl(), {
      headers: writerHeaders,
      body: buildCreateExternalSourceData({ id: 'scout-external-source-custom-id' }),
    });

    expect(response).toHaveStatusCode(201);
    expect(response.body.id).toBe('scout-external-source-custom-id');
  });

  apiTest('should return 409 when the id is already taken', async ({ apiClient, apiServices }) => {
    await apiServices.alertingV2.externalSources.create(
      buildCreateExternalSourceData({ id: 'scout-external-source-taken' })
    );

    const rejectedName = `Second external source ${randomUUID()}`;
    const response = await apiClient.post(getListExternalSourcesUrl(), {
      headers: writerHeaders,
      body: buildCreateExternalSourceData({
        id: 'scout-external-source-taken',
        metadata: { name: rejectedName },
      }),
    });

    expect(response).toHaveStatusCode(409);
    expect(response.body.code).toBe('EXTERNAL_SOURCE_ALREADY_EXISTS');

    // No connector is left for the rejected request. Match by its unique name so connectors other
    // suites create in parallel do not change the result.
    const connectorsResponse = await apiClient.get(getConnectorsUrl(), { headers: writerHeaders });
    expect(connectorsResponse).toHaveStatusCode(200);
    expect(
      connectorsResponse.body.filter(({ name }: { name: string }) => name === rejectedName)
    ).toHaveLength(0);
  });

  apiTest('should return 400 when the type is missing', async ({ apiClient }) => {
    const { type, ...withoutType } = buildCreateExternalSourceData();

    const response = await apiClient.post(getListExternalSourcesUrl(), {
      headers: writerHeaders,
      body: withoutType,
    });

    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest('should return 400 for an unknown type', async ({ apiClient }) => {
    const response = await apiClient.post(getListExternalSourcesUrl(), {
      headers: writerHeaders,
      body: { ...buildCreateExternalSourceData(), type: 'pagerduty' },
    });

    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest(
    'should return 400 for routing tags on a signal external source',
    async ({ apiClient }) => {
      const response = await apiClient.post(getListExternalSourcesUrl(), {
        headers: writerHeaders,
        body: buildCreateExternalSourceData({ kind: 'signal' }),
      });

      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('BAD_REQUEST');
    }
  );

  apiTest(
    'space: should create the external source and its connector in the non-default space in the URL',
    async ({ apiClient }) => {
      const response = await apiClient.post(getListExternalSourcesUrl(undefined, OTHER_SPACE_ID), {
        headers: writerHeaders,
        body: buildCreateExternalSourceData({ id: 'scout-external-source-other-space' }),
      });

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
    'authorization: should return 403 and create nothing for a user without connector privileges',
    async ({ apiClient, apiServices, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(ALERTING_V2_ALERTS_ALL_ROLE);

      const response = await apiClient.post(getListExternalSourcesUrl(), {
        headers: { ...cookieHeader, ...testData.COMMON_HEADERS },
        body: buildCreateExternalSourceData({ id: 'scout-external-source-no-connectors' }),
      });

      expect(response).toHaveStatusCode(403);

      expect(
        await apiServices.alertingV2.externalSources.exists('scout-external-source-no-connectors')
      ).toBe(false);
    }
  );

  apiTest(
    'authorization: should return 403 for a user with read-only alerts privileges',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(ALERTING_V2_ALERTS_READ_ROLE);

      const response = await apiClient.post(getListExternalSourcesUrl(), {
        headers: { ...cookieHeader, ...testData.COMMON_HEADERS },
        body: buildCreateExternalSourceData(),
      });

      expect(response).toHaveStatusCode(403);
    }
  );

  apiTest(
    'authorization: should return 403 for a user without alerting_v2 privileges',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(NO_ACCESS_ROLE);

      const response = await apiClient.post(getListExternalSourcesUrl(), {
        headers: { ...cookieHeader, ...testData.COMMON_HEADERS },
        body: buildCreateExternalSourceData(),
      });

      expect(response).toHaveStatusCode(403);
    }
  );
});

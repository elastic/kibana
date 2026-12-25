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
  getListExternalSourceTypesUrl,
  NO_ACCESS_ROLE,
  testData,
} from '../fixtures';

apiTest.describe('List external source types API', { tag: testData.API_ENGINE_TAG }, () => {
  apiTest(
    'should report every external source type as available with the default license and config',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(ALERTING_V2_ALERTS_READ_ROLE);

      const response = await apiClient.get(getListExternalSourceTypesUrl(), {
        headers: { ...cookieHeader, ...testData.COMMON_HEADERS },
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual({
        inbound_events_enabled: true,
        types: [
          {
            type: 'datadog',
            connector_type_id: '.datadog',
            available: true,
            minimum_license_required: 'enterprise',
            checks: {
              connector_type_registered: true,
              enabled_in_config: true,
              enabled_in_license: true,
            },
          },
        ],
      });
    }
  );

  apiTest(
    'authorization: should return 403 for a user without alerting_v2 privileges',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(NO_ACCESS_ROLE);

      const response = await apiClient.get(getListExternalSourceTypesUrl(), {
        headers: { ...cookieHeader, ...testData.COMMON_HEADERS },
      });

      expect(response).toHaveStatusCode(403);
    }
  );
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-oblt/api';
import type { ServiceMapResponse } from '@kbn/apm-types';
import {
  apiTest,
  COMMON_HEADERS,
  getServiceMap,
  SERVICE_MAP_GROUPING_ELSEWHERE,
  SERVICE_MAP_GROUPING_END_DATE,
  SERVICE_MAP_GROUPING_ENVIRONMENT,
  SERVICE_MAP_GROUPING_SERVICES,
  SERVICE_MAP_GROUPING_START_DATE,
} from '../../fixtures';
import { disableServiceMapGrouping, removeServiceMapGroupingOverride } from '../../../shared';

// Removed together with the service map grouping flag: https://github.com/elastic/kibana/issues/300607
// Failing: See https://github.com/elastic/kibana/issues/313013
apiTest.describe.skip(
  'Service map grouping with service map grouping disabled',
  // Local servers only: Cloud serves the flag remotely, and it can only be overridden locally
  // (see `disableServiceMapGrouping`)
  { tag: ['@local-stateful-classic', '@local-serverless-observability_complete'] },
  () => {
    let headers: Record<string, string>;

    apiTest.beforeAll(async ({ apiServices, samlAuth }) => {
      await disableServiceMapGrouping(apiServices);
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
      headers = { ...COMMON_HEADERS, ...cookieHeader };
    });

    apiTest.afterAll(async ({ apiServices }) => {
      await removeServiceMapGroupingOverride(apiServices);
    });

    apiTest('does not group the map, however many services it has', async ({ apiClient }) => {
      const response = await getServiceMap(apiClient, {
        headers,
        query: {
          start: SERVICE_MAP_GROUPING_START_DATE,
          end: SERVICE_MAP_GROUPING_END_DATE,
          environment: SERVICE_MAP_GROUPING_ENVIRONMENT,
        },
      });

      expect(response).toHaveStatusCode(200);
      const body = response.body as ServiceMapResponse;
      // the service that runs elsewhere has no stats in this environment
      expect(body.servicesData).toHaveLength(
        SERVICE_MAP_GROUPING_SERVICES.filter(
          (service) => service !== SERVICE_MAP_GROUPING_ELSEWHERE
        ).length
      );
      expect(body.serviceGrouping).toBeUndefined();
    });
  }
);

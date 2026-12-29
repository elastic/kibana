/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-oblt/api';
import type { ServiceMapResponse } from '@kbn/apm-types';
import { ApmDocumentType, RollupInterval } from '@kbn/apm-types';
import {
  apiTest,
  COMMON_HEADERS,
  getServiceMap,
  toSourceQuery,
  testData,
  SERVICE_MAP_STATS_BACKEND,
  SERVICE_MAP_STATS_END_DATE,
  SERVICE_MAP_STATS_FRONTEND,
  SERVICE_MAP_STATS_START_DATE,
  SERVICE_MAP_STATS_WORKER,
} from '../../fixtures';
import { disableServiceMapGrouping, removeServiceMapGroupingOverride } from '../../../shared';

const STATS_QUERY = {
  start: SERVICE_MAP_STATS_START_DATE,
  end: SERVICE_MAP_STATS_END_DATE,
  environment: testData.ENVIRONMENT_ALL,
};

const ALL_SERVICES = [
  SERVICE_MAP_STATS_BACKEND,
  SERVICE_MAP_STATS_FRONTEND,
  SERVICE_MAP_STATS_WORKER,
].sort();

const getServiceNames = (body: ServiceMapResponse) =>
  body.servicesData.map((service) => service['service.name']).sort();

const getServicesWithStats = (body: ServiceMapResponse) =>
  body.servicesData
    .filter((service) => 'stats' in service)
    .map((service) => service['service.name']);

// Removed together with the service map grouping flag, when the stats are always returned:
// https://github.com/elastic/kibana/issues/300607
// Failing: See https://github.com/elastic/kibana/issues/313014
apiTest.describe.skip(
  'Service map stats with service map grouping disabled',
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

    apiTest('returns the services without stats', async ({ apiClient }) => {
      const response = await getServiceMap(apiClient, { headers, query: STATS_QUERY });

      expect(response).toHaveStatusCode(200);
      expect(getServiceNames(response.body)).toStrictEqual(ALL_SERVICES);
      expect(getServicesWithStats(response.body)).toStrictEqual([]);
    });

    apiTest('ignores a data source sent anyway', async ({ apiClient }) => {
      const response = await getServiceMap(apiClient, {
        headers,
        query: {
          ...STATS_QUERY,
          ...toSourceQuery({
            documentType: ApmDocumentType.ServiceTransactionMetric,
            rollupInterval: RollupInterval.OneMinute,
            useDurationSummary: true,
          }),
        },
      });

      expect(response).toHaveStatusCode(200);
      expect(getServiceNames(response.body)).toStrictEqual(ALL_SERVICES);
      expect(getServicesWithStats(response.body)).toStrictEqual([]);
    });
  }
);

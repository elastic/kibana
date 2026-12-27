/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import { encodeTabFacets } from '../../../../common/tab_facets';
import type { ApplicationNetworkResponse } from '../../../../common/types/network';
import { testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';

const {
  COMMON_HEADERS,
  DIGITAL_EXPERIENCE_ONLY_ROLE,
  OTEL_APPS,
  OTEL_SHOP_NETWORK,
  STAGING_ENVIRONMENT,
  applicationTabPath,
} = testData;

const emptyFilterOptions = {
  browser: [],
  country: [],
  domain: [],
  method: [],
  os: [],
  requestUrl: [],
  statusCode: [],
};

apiTest.describe('Digital Experience network API', { tag: DIGITAL_EXPERIENCE_TAGS }, () => {
  apiTest.beforeAll(async ({ apiServices }) => {
    await apiServices.core.settings(FLAG_ON_OVERRIDE);
  });

  apiTest.afterAll(async ({ apiServices }) => {
    await apiServices.core.settings(FLAG_RESET_OVERRIDE);
  });

  apiTest(
    'counts all traces per host independently of the slowest requests',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
      const response = await apiClient.get(applicationTabPath(OTEL_APPS.shop, 'network/coverage'), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual([
        { host: 'otel-shop.example.com', checked: 5, reached: 1, unchecked: 0 },
      ]);
      const filtered = await apiClient.get(
        applicationTabPath(OTEL_APPS.shop, 'network/coverage', undefined, {
          networkFacets:
            encodeTabFacets('network', { method: [{ value: 'POST', exclude: false }] }) ?? '',
        }),
        { headers: { ...COMMON_HEADERS, ...cookieHeader }, responseType: 'json' }
      );
      expect(filtered).toHaveStatusCode(200);
      expect(filtered.body).toStrictEqual([
        { host: 'otel-shop.example.com', checked: 1, reached: 1, unchecked: 0 },
      ]);
    }
  );

  apiTest(
    'returns the HTTP requests and slowest resources of the application',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const response = await apiClient.get(applicationTabPath(OTEL_APPS.shop, 'network'), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      const { httpRequests, slowestResources, environments } =
        response.body as ApplicationNetworkResponse;
      expect(
        httpRequests.map(({ slowestRequest, slowestFailedRequest, ...group }) => group)
      ).toStrictEqual(OTEL_SHOP_NETWORK.httpRequests);
      const [getApi, checkout] = httpRequests;
      // The requests of `GET /api` tie in duration and none failed, and no backend service has a
      // span in their traces.
      expect(OTEL_SHOP_NETWORK.getApiTraceIds).toContain(getApi.slowestRequest?.traceId);
      expect(getApi.slowestRequest?.backendSpanCount).toBe(0);
      expect(getApi.slowestFailedRequest).toBeNull();
      // The trace of the checkout has a span of the backend service, an OTel SDK's, which APM has no
      // transaction of: the trace is read in Discover.
      // Its spans are read in the indices of APM's settings, which include the OTel trace indices.
      const checkoutTrace = {
        ...OTEL_SHOP_NETWORK.checkoutTrace,
        statusCode: 500,
        traceIndices: expect.stringContaining('traces-*.otel-*'),
      };
      expect(checkout.slowestRequest).toStrictEqual(checkoutTrace);
      expect(checkout.slowestFailedRequest).toStrictEqual(checkoutTrace);
      expect(slowestResources).toStrictEqual(OTEL_SHOP_NETWORK.slowestResources);
      expect(environments).toStrictEqual(['production']);
    }
  );

  apiTest(
    'returns empty lists for an application without data, or another environment',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
      const headers = { ...COMMON_HEADERS, ...cookieHeader };

      const missing = await apiClient.get(applicationTabPath('no-such-application', 'network'), {
        headers,
        responseType: 'json',
      });
      expect(missing).toHaveStatusCode(200);
      expect(missing.body).toStrictEqual({
        serviceName: 'no-such-application',
        httpRequests: [],
        slowestResources: [],
        filterOptions: emptyFilterOptions,
        environments: [],
      });

      const staging = await apiClient.get(
        applicationTabPath(OTEL_APPS.shop, 'network', STAGING_ENVIRONMENT),
        { headers, responseType: 'json' }
      );
      expect(staging).toHaveStatusCode(200);
      expect(staging.body).toStrictEqual({
        serviceName: OTEL_APPS.shop,
        httpRequests: [],
        slowestResources: [],
        filterOptions: emptyFilterOptions,
        environments: ['production'],
      });
    }
  );

  apiTest(
    'lists an environment with page loads but no resources',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const response = await apiClient.get(applicationTabPath(OTEL_APPS.docs, 'network'), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual({
        serviceName: OTEL_APPS.docs,
        httpRequests: [],
        slowestResources: [],
        filterOptions: emptyFilterOptions,
        environments: [STAGING_ENVIRONMENT],
      });
    }
  );

  apiTest('returns 403 without the APM privilege', async ({ apiClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser(DIGITAL_EXPERIENCE_ONLY_ROLE);

    const response = await apiClient.get(applicationTabPath(OTEL_APPS.shop, 'network'), {
      headers: { ...COMMON_HEADERS, ...cookieHeader },
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(403);
  });
});

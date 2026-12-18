/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import type { SimulateBoostRequest, SimulateBoostResponse } from '../../../../common/types';
import { getBoostTestData } from '../../common/boost_test_data';
import { getEsRejectionReason } from '../../common/elasticsearch';
import { SEARCH_BOOST_READ_ROLE, SEARCH_BOOST_READ_WITHOUT_INDICES_ROLE } from '../../common/roles';
import { COMMON_HEADERS, SIMULATE_PATH, apiTest } from '../fixtures';

const testData = getBoostTestData(`scout-api-simulate-${Date.now().toString(36)}`);

const dataStreamsRule = {
  name: testData.dataStreamsRule,
  index_pattern: `${testData.namespace}-stream-*`,
  boost_profile: testData.dataStreamsProfile,
  priority: 0,
};

const patternRule = {
  name: testData.patternRule,
  index_pattern: `${testData.namespace}-boost-*`,
  boost_profile: testData.indicesProfile,
  priority: 0,
};

// Shard stats take a moment to count a new document.
const SIZE_TIMEOUT_MS = 30_000;

apiTest.describe('Search boost simulate API', { tag: ['@local-serverless-vectordb'] }, () => {
  let readHeaders: Record<string, string>;

  apiTest.beforeAll(async ({ esClient, requestAuth }) => {
    await testData.setUp(esClient);
    const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(SEARCH_BOOST_READ_ROLE);
    readHeaders = { ...COMMON_HEADERS, ...apiKeyHeader };
  });

  apiTest.afterAll(async ({ esClient }) => {
    await testData.tearDown(esClient);
  });

  const simulate = async (
    apiClient: ApiClientFixture,
    body: SimulateBoostRequest,
    headers = readHeaders
  ) => apiClient.post(SIMULATE_PATH, { headers, body, responseType: 'json' });

  apiTest('sizes each period of the data streams a rule applies to', async ({ apiClient }) => {
    await expect
      .poll(
        async () => {
          const response = await simulate(apiClient, { rule: dataStreamsRule });
          expect(response).toHaveStatusCode(200);
          const { storageSizes } = response.body as SimulateBoostResponse;
          return storageSizes[testData.dataStream] ?? 0;
        },
        { timeout: SIZE_TIMEOUT_MS }
      )
      .toBeGreaterThan(0);

    const response = await simulate(apiClient, { rule: dataStreamsRule });
    const { periodSizes, storageSizes } = response.body as SimulateBoostResponse;
    expect(periodSizes?.recent).toBe(storageSizes[testData.dataStream]);
    expect(periodSizes?.standard).toBe(0);
    expect(periodSizes?.background).toBe(0);
  });

  apiTest('only sizes what the rule applies to', async ({ apiClient }) => {
    const response = await simulate(apiClient, { rule: patternRule });

    expect(response).toHaveStatusCode(200);
    const { periodSizes, storageSizes, outrankedByRuleNames } =
      response.body as SimulateBoostResponse;
    expect(periodSizes).toBeUndefined();
    // The exact rule outranks the pattern on the products index.
    expect(Object.keys(storageSizes).sort()).toStrictEqual(
      [testData.reviewsIndex, testData.hiddenIndex].sort()
    );
    expect(outrankedByRuleNames).toStrictEqual({ [testData.productsIndex]: testData.exactRule });
  });

  apiTest('simulates a rule that is not saved', async ({ apiClient }) => {
    const response = await simulate(apiClient, {
      rule: { ...patternRule, name: `${testData.namespace}-draft`, priority: 10 },
    });

    expect(response).toHaveStatusCode(200);
    const { storageSizes, outrankedByRuleNames } = response.body as SimulateBoostResponse;
    // The draft outranks the exact rule on the products index.
    expect(Object.keys(storageSizes).sort()).toStrictEqual(
      [testData.productsIndex, testData.reviewsIndex, testData.hiddenIndex].sort()
    );
    expect(outrankedByRuleNames).toStrictEqual({});
  });

  apiTest('sizes for a user without index privileges', async ({ apiClient, requestAuth }) => {
    const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(
      SEARCH_BOOST_READ_WITHOUT_INDICES_ROLE
    );
    const response = await simulate(
      apiClient,
      { rule: patternRule },
      { ...COMMON_HEADERS, ...apiKeyHeader }
    );

    expect(response).toHaveStatusCode(200);
    const { storageSizes } = response.body as SimulateBoostResponse;
    expect(Object.keys(storageSizes)).toHaveLength(2);
  });

  apiTest('names the rule that a draft rule ties with', async ({ apiClient }) => {
    const response = await simulate(apiClient, {
      rule: {
        ...patternRule,
        name: `${testData.namespace}-draft`,
        index_pattern: `${testData.namespace}-boost-p*`,
      },
    });

    expect(response).toHaveStatusCode(400);
    expect(response.body.attributes).toStrictEqual({
      code: 'priority_tie',
      tiedRuleName: testData.patternRule,
    });
  });

  apiTest(
    'returns the Elasticsearch error for a definition it rejects',
    async ({ apiClient, esClient }) => {
      const body = { rule: { ...patternRule, boost_profile: `${testData.namespace}-missing` } };
      const response = await simulate(apiClient, body);

      expect(response).toHaveStatusCode(400);
      expect(response.body.message).toBe(
        await getEsRejectionReason(esClient, { method: 'POST', path: '/_boost/simulate', body })
      );
    }
  );
});

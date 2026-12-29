/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'node:crypto';
import { expect } from '@kbn/scout/api';
import { INFERENCE_LOCAL_TAGS } from '../../scout_test_tags';
import { apiTest } from '../fixtures';
import {
  COMMON_HEADERS,
  FEATURE_MANAGE_ROLE,
  FEATURE_PRIVILEGED_ROLE,
  INFERENCE_SETTINGS_API_PATH,
  PUBLIC_FEATURE_SETTINGS_API_PATH,
  PUBLIC_FEATURE_SETTINGS_HEADERS,
  SAMPLE_FEATURES,
  publicFeatureSettingPath,
  spacePath,
} from '../constants';

const SPACE_ID = `public-feature-settings-crud-${randomUUID()}`;

const savedFeature = {
  feature_id: 'retired_feature',
  endpoints: [
    {
      id: '.old-endpoint',
      parameters: { reasoning: { effort: 'low' } },
    },
  ],
};

apiTest.describe('Public feature settings CRUD', { tag: [...INFERENCE_LOCAL_TAGS] }, () => {
  let apiKeyHeader: Record<string, string>;
  let cookieHeader: Record<string, string>;

  apiTest.beforeAll(async ({ apiServices, requestAuth, samlAuth }) => {
    ({ apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(FEATURE_MANAGE_ROLE));
    ({ cookieHeader } = await samlAuth.asInteractiveUser(FEATURE_PRIVILEGED_ROLE));
    await apiServices.spaces.create({ id: SPACE_ID, name: SPACE_ID, disabledFeatures: [] });
  });

  apiTest.afterEach(async ({ apiClient }) => {
    await apiClient.put(spacePath(SPACE_ID, PUBLIC_FEATURE_SETTINGS_API_PATH), {
      headers: { ...PUBLIC_FEATURE_SETTINGS_HEADERS, ...apiKeyHeader },
      body: JSON.stringify({ features: [] }),
    });
  });

  apiTest.afterAll(async ({ apiServices }) => {
    await apiServices.spaces.delete(SPACE_ID);
  });

  apiTest('GET returns an empty feature list when nothing is saved', async ({ apiClient }) => {
    const response = await apiClient.get(spacePath(SPACE_ID, PUBLIC_FEATURE_SETTINGS_API_PATH), {
      headers: { ...PUBLIC_FEATURE_SETTINGS_HEADERS, ...apiKeyHeader },
    });

    expect(response).toHaveStatusCode(200);
    expect(response.body).toStrictEqual({ features: [] });
  });

  apiTest(
    'reads saved features with parameters and saves a replacement document',
    async ({ apiClient }) => {
      const seedResponse = await apiClient.put(spacePath(SPACE_ID, INFERENCE_SETTINGS_API_PATH), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        body: JSON.stringify({ features: [savedFeature, SAMPLE_FEATURES.attackDiscoveryClaude] }),
      });

      expect(seedResponse).toHaveStatusCode(200);

      const readResponse = await apiClient.get(
        spacePath(SPACE_ID, PUBLIC_FEATURE_SETTINGS_API_PATH),
        { headers: { ...PUBLIC_FEATURE_SETTINGS_HEADERS, ...apiKeyHeader } }
      );

      expect(readResponse).toHaveStatusCode(200);
      expect(readResponse.body).toStrictEqual({
        features: [savedFeature, SAMPLE_FEATURES.attackDiscoveryClaude],
      });

      const changedSettings = {
        features: [
          {
            feature_id: savedFeature.feature_id,
            endpoints: [{ id: '.new-endpoint', parameters: { reasoning: { effort: 'medium' } } }],
          },
          { feature_id: 'agent_builder', endpoints: [{ id: '.endpoint-b' }] },
        ],
      };
      const writeResponse = await apiClient.put(
        spacePath(SPACE_ID, PUBLIC_FEATURE_SETTINGS_API_PATH),
        {
          headers: { ...PUBLIC_FEATURE_SETTINGS_HEADERS, ...apiKeyHeader },
          body: JSON.stringify(changedSettings),
        }
      );

      expect(writeResponse).toHaveStatusCode(200);
      expect(writeResponse.body).toStrictEqual(changedSettings);

      const rereadResponse = await apiClient.get(
        spacePath(SPACE_ID, PUBLIC_FEATURE_SETTINGS_API_PATH),
        { headers: { ...PUBLIC_FEATURE_SETTINGS_HEADERS, ...apiKeyHeader } }
      );

      expect(rereadResponse).toHaveStatusCode(200);
      expect(rereadResponse.body).toStrictEqual(changedSettings);
    }
  );

  apiTest('updates one saved feature and leaves the others unchanged', async ({ apiClient }) => {
    const seedResponse = await apiClient.put(spacePath(SPACE_ID, INFERENCE_SETTINGS_API_PATH), {
      headers: { ...COMMON_HEADERS, ...cookieHeader },
      body: JSON.stringify({ features: [savedFeature, SAMPLE_FEATURES.attackDiscoveryClaude] }),
    });

    expect(seedResponse).toHaveStatusCode(200);

    const endpoints = [
      { id: '.replacement-endpoint', parameters: { reasoning: { effort: 'high' } } },
    ];
    const expectedFeatures = [
      { feature_id: savedFeature.feature_id, endpoints },
      SAMPLE_FEATURES.attackDiscoveryClaude,
    ];
    const response = await apiClient.put(
      spacePath(SPACE_ID, publicFeatureSettingPath(savedFeature.feature_id)),
      {
        headers: { ...PUBLIC_FEATURE_SETTINGS_HEADERS, ...apiKeyHeader },
        body: JSON.stringify({ endpoints }),
      }
    );

    expect(response).toHaveStatusCode(200);
    expect(response.body.features).toStrictEqual(expectedFeatures);

    const readResponse = await apiClient.get(
      spacePath(SPACE_ID, PUBLIC_FEATURE_SETTINGS_API_PATH),
      { headers: { ...PUBLIC_FEATURE_SETTINGS_HEADERS, ...apiKeyHeader } }
    );

    expect(readResponse).toHaveStatusCode(200);
    expect(readResponse.body.features).toStrictEqual(expectedFeatures);
  });
});

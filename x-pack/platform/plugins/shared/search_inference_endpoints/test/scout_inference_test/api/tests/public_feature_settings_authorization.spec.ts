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
  FEATURE_READ_ROLE,
  NO_INFERENCE_PRIVILEGE_ROLE,
  PUBLIC_FEATURE_SETTINGS_API_PATH,
  PUBLIC_FEATURE_SETTINGS_HEADERS,
  publicFeatureSettingPath,
  SAMPLE_FEATURES,
  spacePath,
} from '../constants';

const SPACE_ID = `public-feature-settings-authorization-${randomUUID()}`;

apiTest.describe(
  'Public feature settings authorization',
  { tag: [...INFERENCE_LOCAL_TAGS] },
  () => {
    let readHeaders: Record<string, string>;
    let noPrivilegeHeaders: Record<string, string>;

    apiTest.beforeAll(async ({ apiServices, requestAuth }) => {
      ({ apiKeyHeader: readHeaders } = await requestAuth.getApiKeyForCustomRole(FEATURE_READ_ROLE));
      ({ apiKeyHeader: noPrivilegeHeaders } = await requestAuth.getApiKeyForCustomRole(
        NO_INFERENCE_PRIVILEGE_ROLE
      ));
      await apiServices.spaces.create({ id: SPACE_ID, name: SPACE_ID, disabledFeatures: [] });
    });

    apiTest.afterAll(async ({ apiServices }) => {
      await apiServices.spaces.delete(SPACE_ID);
    });

    apiTest('a user with read access can GET and cannot PUT', async ({ apiClient }) => {
      const readResponse = await apiClient.get(
        spacePath(SPACE_ID, PUBLIC_FEATURE_SETTINGS_API_PATH),
        { headers: { ...PUBLIC_FEATURE_SETTINGS_HEADERS, ...readHeaders } }
      );
      const writeResponse = await apiClient.put(
        spacePath(SPACE_ID, PUBLIC_FEATURE_SETTINGS_API_PATH),
        {
          headers: { ...PUBLIC_FEATURE_SETTINGS_HEADERS, ...readHeaders },
          body: JSON.stringify({ features: [SAMPLE_FEATURES.agentBuilderAnthropic] }),
        }
      );

      expect(readResponse).toHaveStatusCode(200);
      expect(writeResponse).toHaveStatusCode(403);
    });

    apiTest('a user without the feature privilege cannot GET', async ({ apiClient }) => {
      const response = await apiClient.get(spacePath(SPACE_ID, PUBLIC_FEATURE_SETTINGS_API_PATH), {
        headers: { ...PUBLIC_FEATURE_SETTINGS_HEADERS, ...noPrivilegeHeaders },
      });

      expect(response).toHaveStatusCode(403);
    });

    apiTest('users without manage access cannot update one feature', async ({ apiClient }) => {
      const { feature_id: featureId, endpoints } = SAMPLE_FEATURES.agentBuilderAnthropic;
      const requestPath = spacePath(SPACE_ID, publicFeatureSettingPath(featureId));
      const body = JSON.stringify({ endpoints });

      const readResponse = await apiClient.put(requestPath, {
        headers: { ...PUBLIC_FEATURE_SETTINGS_HEADERS, ...readHeaders },
        body,
      });
      const noPrivilegeResponse = await apiClient.put(requestPath, {
        headers: { ...PUBLIC_FEATURE_SETTINGS_HEADERS, ...noPrivilegeHeaders },
        body,
      });

      expect(readResponse).toHaveStatusCode(403);
      expect(noPrivilegeResponse).toHaveStatusCode(403);
    });
  }
);

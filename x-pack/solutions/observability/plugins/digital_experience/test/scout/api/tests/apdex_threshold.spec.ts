/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { apiTest } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import type { ApdexThreshold } from '../../../../common/apdex';
import { testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';

const { COMMON_HEADERS, createRole } = testData;

const thresholdPath = (serviceName: string) =>
  `internal/digital_experience/applications/${encodeURIComponent(serviceName)}/apdex_threshold`;

/** Reads the threshold, and nothing else, as it is the `read` privilege that is checked here. */
const READ_ROLE = createRole({ digital_experience: ['read'] });
/** Saves it as well. Not the superuser, whose requests no privilege of the feature gates. */
const ALL_ROLE = createRole({ digital_experience: ['all'] });

apiTest.describe('Digital Experience Apdex threshold', { tag: DIGITAL_EXPERIENCE_TAGS }, () => {
  // The routes answer only while the app is enabled.
  apiTest.beforeAll(async ({ apiServices }) => {
    await apiServices.core.settings(FLAG_ON_OVERRIDE);
  });

  apiTest.afterAll(async ({ apiServices }) => {
    await apiServices.core.settings(FLAG_RESET_OVERRIDE);
  });

  apiTest(
    'lets the all privilege save a threshold, read it back and restore the default',
    async ({ apiClient, requestAuth }) => {
      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(ALL_ROLE);
      const headers = { ...COMMON_HEADERS, ...apiKeyHeader };
      const path = thresholdPath(`scout-apdex-${randomUUID()}`);

      const initial = await apiClient.get(path, { headers, responseType: 'json' });
      expect(initial).toHaveStatusCode(200);
      expect(initial.body as ApdexThreshold).toStrictEqual({ thresholdMs: 3000, isDefault: true });

      const saved = await apiClient.put(path, {
        headers,
        body: { thresholdMs: 2000 },
        responseType: 'json',
      });
      expect(saved).toHaveStatusCode(200);
      expect(saved.body as ApdexThreshold).toStrictEqual({ thresholdMs: 2000, isDefault: false });

      const read = await apiClient.get(path, { headers, responseType: 'json' });
      expect(read.body as ApdexThreshold).toStrictEqual({ thresholdMs: 2000, isDefault: false });

      const reset = await apiClient.put(path, {
        headers,
        body: { thresholdMs: null },
        responseType: 'json',
      });
      expect(reset).toHaveStatusCode(200);
      expect(reset.body as ApdexThreshold).toStrictEqual({ thresholdMs: 3000, isDefault: true });

      const afterReset = await apiClient.get(path, { headers, responseType: 'json' });
      expect(afterReset.body as ApdexThreshold).toStrictEqual({
        thresholdMs: 3000,
        isDefault: true,
      });
    }
  );

  apiTest(
    'refuses a threshold out of bounds or not whole with a 400',
    async ({ apiClient, requestAuth }) => {
      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(ALL_ROLE);
      const headers = { ...COMMON_HEADERS, ...apiKeyHeader };
      const path = thresholdPath(`scout-apdex-${randomUUID()}`);

      for (const thresholdMs of [99, 60001, 2500.5, '3000']) {
        const response = await apiClient.put(path, {
          headers,
          body: { thresholdMs },
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(400);
      }

      const read = await apiClient.get(path, { headers, responseType: 'json' });
      expect(read.body as ApdexThreshold).toStrictEqual({ thresholdMs: 3000, isDefault: true });
    }
  );

  apiTest(
    'lets the read privilege read the default, and refuses it saving with a 403',
    async ({ apiClient, requestAuth }) => {
      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(READ_ROLE);
      const headers = { ...COMMON_HEADERS, ...apiKeyHeader };
      const path = thresholdPath(`scout-apdex-${randomUUID()}`);

      const refused = await apiClient.put(path, {
        headers,
        body: { thresholdMs: 2000 },
        responseType: 'json',
      });
      expect(refused).toHaveStatusCode(403);

      const read = await apiClient.get(path, { headers, responseType: 'json' });
      expect(read).toHaveStatusCode(200);
      expect(read.body as ApdexThreshold).toStrictEqual({ thresholdMs: 3000, isDefault: true });
    }
  );
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { apiTest } from '../fixtures';

apiTest.describe('GET /api/features with global all', { tag: tags.stateful.classic }, () => {
  apiTest('returns the features', async ({ apiClient, requestAuth }) => {
    const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole({
      elasticsearch: { cluster: [] },
      kibana: [{ base: ['all'], feature: {}, spaces: ['*'] }],
    });
    const response = await apiClient.get('/api/features', { headers: apiKeyHeader });

    expect(response).toHaveStatusCode(200);
  });
});

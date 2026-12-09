/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { apiTest } from '../fixtures';

apiTest.describe('GET /api/features with dashboard only', { tag: tags.stateful.classic }, () => {
  apiTest('rejects a user without global all', async ({ apiClient, requestAuth }) => {
    const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole({
      elasticsearch: { cluster: [] },
      kibana: [{ base: [], feature: { dashboard: ['all'] }, spaces: ['*'] }],
    });
    const response = await apiClient.get('/api/features', { headers: apiKeyHeader });

    expect(response).toHaveStatusCode(403);
  });
});

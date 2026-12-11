/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import { createSessionCookie, getCurrentUser } from '../fixtures/token_helpers';

apiTest.describe('Token authentication: session', { tag: ['@local-stateful-classic'] }, () => {
  apiTest('accepts valid session cookie', async ({ apiClient, config }) => {
    const cookie = await createSessionCookie(apiClient, config);

    const response = await getCurrentUser(apiClient, cookie);

    expect(response).toHaveStatusCode(200);
  });

  apiTest(
    'accepts multiple requests for a single valid session cookie',
    async ({ apiClient, config }) => {
      const cookie = await createSessionCookie(apiClient, config);

      // try it once
      const responseOne = await getCurrentUser(apiClient, cookie);
      expect(responseOne).toHaveStatusCode(200);

      // try it again to verify it isn't invalidated after a single request
      const responseTwo = await getCurrentUser(apiClient, cookie);
      expect(responseTwo).toHaveStatusCode(200);
    }
  );
});

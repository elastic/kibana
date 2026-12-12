/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';

import { apiTest, tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import {
  deleteNativeUser,
  invalidateMatchingSessions,
  loginWithBasic,
  putNativeUser,
  SESSION_API_HEADERS,
} from '../../../scout_session_management/helpers';

const username = `scout_logout_${randomUUID()}`;
const password = randomUUID();

apiTest.describe('Cookie session logout', { tag: tags.stateful.classic }, () => {
  apiTest.beforeAll(async ({ esClient }) => {
    await putNativeUser(esClient, username, password, ['kibana_admin'], 'Logout Test User');
  });

  apiTest.afterAll(async ({ apiClient, config, esClient }) => {
    await invalidateMatchingSessions(apiClient, config, {
      provider: { type: 'basic', name: 'cloud-basic' },
      username,
    });
    await deleteNativeUser(esClient, username);
  });

  apiTest('invalidates the saved session cookie on logout', async ({ apiClient }) => {
    const cookie = await loginWithBasic(apiClient, username, password, 'cloud-basic');
    const headers = { ...SESSION_API_HEADERS, Cookie: cookie };

    expect(await apiClient.get('/internal/security/me', { headers })).toHaveStatusCode(200);
    expect(
      await apiClient.get('/api/security/logout', { headers: { Cookie: cookie } })
    ).toHaveStatusCode(302);
    expect(await apiClient.get('/internal/security/me', { headers })).toHaveStatusCode(401);
  });
});

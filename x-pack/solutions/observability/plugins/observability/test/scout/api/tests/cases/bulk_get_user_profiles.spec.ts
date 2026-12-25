/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest, tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import {
  BULK_GET_USER_PROFILES_URL,
  INTERNAL_API_HEADERS,
  getCurrentUser,
} from '@kbn/cases-plugin/test/scout/api/fixtures/requests';
import { obsCasesAll } from '../../fixtures/cases_roles';

apiTest.describe(
  'Observability Cases bulk get user profiles',
  { tag: tags.stateful.classic },
  () => {
    apiTest('obsCasesAll can bulk get valid user profiles', async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(obsCasesAll);
      const { username, profileUid } = await getCurrentUser(apiClient, cookieHeader);

      const response = await apiClient.post(BULK_GET_USER_PROFILES_URL, {
        headers: { ...INTERNAL_API_HEADERS, ...cookieHeader },
        body: { uids: [profileUid], dataPath: 'avatar' },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      const usernames = response.body.map(
        ({ user }: { user: { username: string } }) => user.username
      );
      expect(usernames).toContain(username);
    });
  }
);

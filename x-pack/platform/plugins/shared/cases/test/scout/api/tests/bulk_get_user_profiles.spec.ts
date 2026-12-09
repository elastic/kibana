/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import type { KibanaRole } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { GENERAL_CASES_OWNER } from '../../../../common/constants';
import { apiTest } from '../fixtures';
import {
  NO_KIBANA_PRIVILEGES_ROLE,
  casesAll,
  casesRead,
  obsCasesRead,
  secAllCasesNone,
  secReadCasesRead,
} from '../fixtures/roles';
import {
  BULK_GET_USER_PROFILES_URL,
  INTERNAL_API_HEADERS,
  SUGGEST_USER_PROFILES_URL,
  getCurrentUser,
} from '../fixtures/requests';

interface Scenario {
  name: string;
  role: KibanaRole;
}

const canBulkGet: Scenario[] = [
  { name: 'secReadCasesRead', role: secReadCasesRead },
  { name: 'casesRead', role: casesRead },
  { name: 'obsCasesRead', role: obsCasesRead },
  { name: 'secAllCasesNone', role: secAllCasesNone },
];

apiTest.describe('Bulk get user profiles', { tag: tags.stateful.classic }, () => {
  apiTest('casesAll can bulk get valid user profiles', async ({ apiClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser(casesAll);
    const { username } = await getCurrentUser(apiClient, cookieHeader);

    const suggestResponse = await apiClient.post(SUGGEST_USER_PROFILES_URL, {
      headers: { ...INTERNAL_API_HEADERS, ...cookieHeader },
      body: { name: username, owners: [GENERAL_CASES_OWNER] },
      responseType: 'json',
    });
    expect(suggestResponse).toHaveStatusCode(200);
    const suggestedUids: string[] = suggestResponse.body.map(({ uid }: { uid: string }) => uid);

    const response = await apiClient.post(BULK_GET_USER_PROFILES_URL, {
      headers: { ...INTERNAL_API_HEADERS, ...cookieHeader },
      body: { uids: suggestedUids, dataPath: 'avatar' },
      responseType: 'json',
    });
    expect(response).toHaveStatusCode(200);
    const usernames = response.body.map(
      ({ user }: { user: { username: string } }) => user.username
    );
    expect(usernames).toContain(username);
  });

  for (const { name, role } of canBulkGet) {
    apiTest(`${name} can bulk get user profiles`, async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(role);
      const response = await apiClient.post(BULK_GET_USER_PROFILES_URL, {
        headers: { ...INTERNAL_API_HEADERS, ...cookieHeader },
        body: { uids: ['1'], dataPath: 'avatar' },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
    });
  }

  apiTest(
    'a user without Kibana privileges cannot bulk get user profiles because they lack the bulkGetUserProfiles privilege',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(NO_KIBANA_PRIVILEGES_ROLE);
      const response = await apiClient.post(BULK_GET_USER_PROFILES_URL, {
        headers: { ...INTERNAL_API_HEADERS, ...cookieHeader },
        body: { uids: ['1'], dataPath: 'avatar' },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(403);
    }
  );
});

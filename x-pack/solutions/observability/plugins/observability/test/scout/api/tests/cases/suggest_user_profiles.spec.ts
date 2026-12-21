/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest, tags } from '@kbn/scout-oblt';
import type { KibanaRole } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import { OBSERVABILITY_OWNER } from '@kbn/cases-plugin/common/constants';
import {
  INTERNAL_API_HEADERS,
  SUGGEST_USER_PROFILES_URL,
  getCurrentUser,
} from '@kbn/cases-plugin/test/scout/api/fixtures/requests';
import { obsCasesAll, obsCasesOnlyDelete, obsCasesRead } from '../../fixtures/cases_roles';

interface Scenario {
  name: string;
  role: KibanaRole;
}

const canSuggest: Scenario[] = [
  { name: 'obsCasesAll', role: obsCasesAll },
  { name: 'obsCasesRead', role: obsCasesRead },
];

apiTest.describe(
  'Observability Cases suggest user profiles',
  { tag: tags.stateful.classic },
  () => {
    for (const { name, role } of canSuggest) {
      apiTest(`${name} can retrieve user profile suggestions`, async ({ apiClient, samlAuth }) => {
        // Search for another, fully privileged user: a caller who can only find themselves would
        // pass a search for their own username.
        const { cookieHeader: adminCookieHeader } = await samlAuth.asInteractiveUser('admin');
        const { username: adminUsername } = await getCurrentUser(apiClient, adminCookieHeader);
        const { cookieHeader } = await samlAuth.asInteractiveUser(role);

        const response = await apiClient.post(SUGGEST_USER_PROFILES_URL, {
          headers: { ...INTERNAL_API_HEADERS, ...cookieHeader },
          body: { name: adminUsername, owners: [OBSERVABILITY_OWNER] },
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(200);
        const usernames = response.body.map(
          ({ user }: { user: { username: string } }) => user.username
        );
        expect(usernames).toContain(adminUsername);
      });
    }

    apiTest(
      'obsCasesOnlyDelete cannot retrieve user profile suggestions because they lack privileges',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser(obsCasesOnlyDelete);
        const { username } = await getCurrentUser(apiClient, cookieHeader);

        const response = await apiClient.post(SUGGEST_USER_PROFILES_URL, {
          headers: { ...INTERNAL_API_HEADERS, ...cookieHeader },
          body: { name: username, owners: [OBSERVABILITY_OWNER], size: 1 },
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(403);
      }
    );
  }
);

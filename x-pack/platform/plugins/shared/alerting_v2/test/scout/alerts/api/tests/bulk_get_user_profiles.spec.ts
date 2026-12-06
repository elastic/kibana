/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import type { ApiClientFixture, KibanaRole, RequestAuthFixture } from '@kbn/scout';
import { ALERTING_V2_INTERNAL_SUGGESTIONS_USER_PROFILES_API_PATH } from '@kbn/alerting-v2-constants';
import {
  ALERTING_V2_ACTION_POLICIES_ALL_ROLE,
  ALERTING_V2_ACTION_POLICIES_READ_ROLE,
  ALERTING_V2_ALERTS_ALL_ROLE,
  ALERTING_V2_ALERTS_READ_ROLE,
  ALERTING_V2_EXECUTION_HISTORY_READ_ROLE,
  ALERTING_V2_RULES_ALL_ROLE,
  ALERTING_V2_RULES_READ_ROLE,
  apiTest,
  NO_ACCESS_ROLE,
  testData,
} from '../fixtures';

/**
 * Security-owned route alerting_v2 pages use to resolve user display
 * names and avatars. It is gated by the `bulkGetUserProfiles` API privilege.
 */
const BULK_GET_USER_PROFILES_PATH = '/internal/security/user_profile/_bulk_get';

/**
 * Bulk get only returns profiles that have been activated, and a profile is
 * activated when a user logs in interactively. The suite signs in as this role
 * once and looks up the resulting profile.
 */
const SEEDED_PROFILE_ROLE = 'viewer';

interface UserProfileResponse {
  uid: string;
  user: { username: string };
}

/**
 * Every role grants `discover` alongside its alerting_v2 feature, so the
 * execution history role doubles as a control: a 200 for the granted roles can
 * only come from their alerting_v2 feature privilege.
 */
const GRANTED_ROLES: ReadonlyArray<{ name: string; role: KibanaRole }> = [
  { name: 'rules all', role: ALERTING_V2_RULES_ALL_ROLE },
  { name: 'rules read', role: ALERTING_V2_RULES_READ_ROLE },
  { name: 'alerts all', role: ALERTING_V2_ALERTS_ALL_ROLE },
  { name: 'alerts read', role: ALERTING_V2_ALERTS_READ_ROLE },
  { name: 'action policies all', role: ALERTING_V2_ACTION_POLICIES_ALL_ROLE },
  { name: 'action policies read', role: ALERTING_V2_ACTION_POLICIES_READ_ROLE },
];

const getHeadersForRole = async (
  requestAuth: RequestAuthFixture,
  role: KibanaRole
): Promise<Record<string, string>> => {
  const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(role);
  return { ...testData.COMMON_HEADERS, ...apiKeyHeader };
};

const bulkGetProfiles = (
  apiClient: ApiClientFixture,
  uids: string[],
  headers: Record<string, string>
) => apiClient.post(BULK_GET_USER_PROFILES_PATH, { headers, body: { uids }, responseType: 'json' });

const getUsernames = (body: unknown): string[] =>
  Array.isArray(body) ? (body as UserProfileResponse[]).map(({ user }) => user.username) : [];

apiTest.describe('Bulk get user profiles API', { tag: testData.API_ENGINE_TAG }, () => {
  let seededUid: string;
  let seededUsername: string;

  apiTest.beforeAll(async ({ apiClient, requestAuth, samlAuth }) => {
    await samlAuth.asInteractiveUser(SEEDED_PROFILE_ROLE);
    const { username } = await samlAuth.session.getUserData(SEEDED_PROFILE_ROLE);
    seededUsername = username;

    const suggestionHeaders = await getHeadersForRole(requestAuth, ALERTING_V2_ALERTS_READ_ROLE);

    /* Profile activation happens asynchronously on login, so poll until the
     * freshly activated profile becomes searchable and its uid is known. */
    await expect
      .poll(
        async () => {
          const response = await apiClient.post(
            ALERTING_V2_INTERNAL_SUGGESTIONS_USER_PROFILES_API_PATH,
            { headers: suggestionHeaders, body: { name: seededUsername }, responseType: 'json' }
          );
          const profiles: UserProfileResponse[] = Array.isArray(response.body) ? response.body : [];
          const match = profiles.find(({ user }) => user.username === seededUsername);
          seededUid = match?.uid ?? '';
          return seededUid;
        },
        { timeout: testData.POLL_TIMEOUT_MS, intervals: [testData.POLL_INTERVAL_MS] }
      )
      .not.toBe('');
  });

  for (const { name, role } of GRANTED_ROLES) {
    apiTest(
      `authorization: returns the profile for a user with ${name} privileges`,
      async ({ apiClient, requestAuth }) => {
        const headers = await getHeadersForRole(requestAuth, role);

        const response = await bulkGetProfiles(apiClient, [seededUid], headers);

        expect(response).toHaveStatusCode(200);
        expect(getUsernames(response.body)).toStrictEqual([seededUsername]);
      }
    );
  }

  apiTest(
    'authorization: returns 403 for a user with only execution history privileges',
    async ({ apiClient, requestAuth }) => {
      const headers = await getHeadersForRole(requestAuth, ALERTING_V2_EXECUTION_HISTORY_READ_ROLE);

      const response = await bulkGetProfiles(apiClient, [seededUid], headers);

      expect(response).toHaveStatusCode(403);
      expect(response.body.message).toContain('bulkGetUserProfiles');
    }
  );

  apiTest(
    'authorization: returns 403 for a user without alerting_v2 privileges',
    async ({ apiClient, requestAuth }) => {
      const headers = await getHeadersForRole(requestAuth, NO_ACCESS_ROLE);

      const response = await bulkGetProfiles(apiClient, [seededUid], headers);

      expect(response).toHaveStatusCode(403);
      expect(response.body.message).toContain('bulkGetUserProfiles');
    }
  );
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture, EsClient } from '@kbn/scout';
import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

const COMMON_HEADERS = { 'kbn-xsrf': 'true', 'x-elastic-internal-origin': 'kibana' };

const ROLE_NAME = 'test_kept_profile_ids';
const PASSWORD = 'changeme-before';
const CHANGED_PASSWORD = 'changeme-after';

/** What the test endpoint returns for a credential resolved on a fake request. */
interface FakeRequestProfileId {
  profileId?: string | null;
  errorStatusCode?: number | null;
}

const basicAuthorization = (username: string, password: string) =>
  `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;

/** Resolves the profile ID of a credential on a fake request, the way a background task does. */
const resolveOnFakeRequest = async (apiClient: ApiClientFixture, authorization: string) => {
  const response = await apiClient.post<FakeRequestProfileId>(
    'test_endpoints/user_profile/fake_request_profile_id',
    { headers: COMMON_HEADERS, responseType: 'json', body: { authorization } }
  );
  expect(response).toHaveStatusCode(200);
  return response.body;
};

/** Gets the profile of the current user over HTTP, where Kibana authenticates the credential. */
const getProfileOverHttp = (apiClient: ApiClientFixture, authorization: string) =>
  apiClient.get('internal/security/user_profile', {
    headers: { ...COMMON_HEADERS, Authorization: authorization },
    responseType: 'json',
  });

const getProfileFullName = async (esClient: EsClient, uid: string) => {
  const { profiles } = await esClient.security.getUserProfile({ uid });
  return profiles[0]?.user.full_name;
};

// Kibana keeps the profile ID that it resolves for a credential, so these tests check that a kept
// ID is used again, and that it never outlives the credential that it was resolved for.
apiTest.describe(
  'Profile IDs kept for Elasticsearch credentials',
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest.beforeAll(async ({ esClient }) => {
      // The API key reads itself to find the profile of its creator.
      await esClient.security.putRole({ name: ROLE_NAME, cluster: ['manage_own_api_key'] });
    });

    apiTest.afterAll(async ({ esClient }) => {
      await esClient.security.deleteRole({ name: ROLE_NAME });
    });

    apiTest(
      'uses the profile ID of Basic credentials again without activating the profile',
      async ({ apiClient, esClient }) => {
        const username = 'test_kept_profile_id_basic';
        const user = { username, password: PASSWORD, roles: [ROLE_NAME] };
        await esClient.security.putUser({ ...user, full_name: 'Before' });

        try {
          const authorization = basicAuthorization(username, PASSWORD);
          const { profileId } = await resolveOnFakeRequest(apiClient, authorization);
          expect(typeof profileId).toBe('string');
          expect(await getProfileFullName(esClient, profileId!)).toBe('Before');

          // Each activation copies the user's full name into the profile, so the profile keeps the
          // old name for as long as Kibana uses the kept profile ID instead of activating again.
          await esClient.security.putUser({ ...user, full_name: 'After' });

          expect(await resolveOnFakeRequest(apiClient, authorization)).toStrictEqual({ profileId });
          const response = await getProfileOverHttp(apiClient, authorization);
          expect(response).toHaveStatusCode(200);
          expect(response.body.uid).toBe(profileId);
          expect(await getProfileFullName(esClient, profileId!)).toBe('Before');
        } finally {
          await esClient.security.deleteUser({ username });
        }
      }
    );

    apiTest(
      'stops resolving Basic credentials after the password changes',
      async ({ apiClient, esClient }) => {
        const username = 'test_kept_profile_id_password';
        await esClient.security.putUser({ username, password: PASSWORD, roles: [ROLE_NAME] });

        try {
          const oldAuthorization = basicAuthorization(username, PASSWORD);
          const { profileId } = await resolveOnFakeRequest(apiClient, oldAuthorization);
          expect(typeof profileId).toBe('string');

          await esClient.security.changePassword({ username, password: CHANGED_PASSWORD });

          // Kibana authenticates an HTTP request before it resolves the profile.
          expect(await getProfileOverHttp(apiClient, oldAuthorization)).toHaveStatusCode(401);
          // A fake request is not authenticated by Kibana, so the kept profile ID is used only
          // after Elasticsearch accepts the credentials.
          expect(await resolveOnFakeRequest(apiClient, oldAuthorization)).toStrictEqual({
            errorStatusCode: 401,
          });

          // The new password belongs to the same user, and so to the same profile.
          const newAuthorization = basicAuthorization(username, CHANGED_PASSWORD);
          expect(await resolveOnFakeRequest(apiClient, newAuthorization)).toStrictEqual({
            profileId,
          });
        } finally {
          await esClient.security.deleteUser({ username });
        }
      }
    );

    apiTest(
      'stops resolving a Stack API key after the key is invalidated',
      async ({ apiClient, esClient }) => {
        const username = 'test_kept_profile_id_api_key';
        await esClient.security.putUser({ username, password: PASSWORD, roles: [ROLE_NAME] });

        try {
          // Elasticsearch creates the profile of the key's creator when it activates the profile.
          const { profileId } = await resolveOnFakeRequest(
            apiClient,
            basicAuthorization(username, PASSWORD)
          );
          expect(typeof profileId).toBe('string');

          const apiKey = await esClient.security.grantApiKey({
            grant_type: 'password',
            username,
            password: PASSWORD,
            api_key: { name: 'test_kept_profile_id' },
          });
          const authorization = `ApiKey ${apiKey.encoded}`;

          expect(await resolveOnFakeRequest(apiClient, authorization)).toStrictEqual({ profileId });
          const response = await getProfileOverHttp(apiClient, authorization);
          expect(response).toHaveStatusCode(200);
          expect(response.body.uid).toBe(profileId);

          await esClient.security.invalidateApiKey({ ids: [apiKey.id] });

          // Kibana authenticates an HTTP request before it resolves the profile.
          expect(await getProfileOverHttp(apiClient, authorization)).toHaveStatusCode(401);
          // A fake request is not authenticated by Kibana, so the kept profile ID is used only
          // after Elasticsearch accepts the key.
          expect(await resolveOnFakeRequest(apiClient, authorization)).toStrictEqual({
            profileId: null,
          });
        } finally {
          await esClient.security.invalidateApiKey({ username });
          await esClient.security.deleteUser({ username });
        }
      }
    );
  }
);

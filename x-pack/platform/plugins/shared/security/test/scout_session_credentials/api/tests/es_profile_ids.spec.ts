/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';

import type { ApiClientFixture, EsClient } from '@kbn/scout';
import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

const COMMON_HEADERS = { 'kbn-xsrf': 'true', 'x-elastic-internal-origin': 'kibana' };

const ROLE_NAME = 'test_cached_profile_ids';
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

// Kibana caches the profile ID that it resolves for a credential, so these tests check that a
// cached ID is used again and always names the user the credential belongs to. Resolving a profile
// ID is not authentication: a cached ID outlives a revoked credential, and Kibana still rejects
// that credential over HTTP.
apiTest.describe(
  'Profile IDs cached for Elasticsearch credentials',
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
      'uses the profile ID of Basic credentials again until the full profile is read',
      async ({ apiClient, esClient }) => {
        const username = 'test_cached_profile_id_basic';
        const user = { username, password: PASSWORD, roles: [ROLE_NAME] };
        await esClient.security.putUser({ ...user, full_name: 'Before' });

        try {
          const authorization = basicAuthorization(username, PASSWORD);
          const { profileId } = await resolveOnFakeRequest(apiClient, authorization);
          expect(typeof profileId).toBe('string');
          expect(await getProfileFullName(esClient, profileId!)).toBe('Before');

          // Each activation copies the user's full name into the profile, so the profile keeps the
          // old name for as long as Kibana uses the cached profile ID instead of activating again.
          await esClient.security.putUser({ ...user, full_name: 'After' });
          expect(await resolveOnFakeRequest(apiClient, authorization)).toStrictEqual({ profileId });
          expect(await getProfileFullName(esClient, profileId!)).toBe('Before');

          // Reading the full profile always activates it, so the profile is up to date.
          const response = await getProfileOverHttp(apiClient, authorization);
          expect(response).toHaveStatusCode(200);
          expect(response.body.uid).toBe(profileId);
          expect(response.body.user.full_name).toBe('After');
          expect(await getProfileFullName(esClient, profileId!)).toBe('After');
        } finally {
          await esClient.security.deleteUser({ username });
        }
      }
    );

    apiTest(
      'caches the profile ID of Basic credentials after the password changes',
      async ({ apiClient, esClient }) => {
        const username = 'test_cached_profile_id_password';
        await esClient.security.putUser({ username, password: PASSWORD, roles: [ROLE_NAME] });

        try {
          const oldAuthorization = basicAuthorization(username, PASSWORD);
          const { profileId } = await resolveOnFakeRequest(apiClient, oldAuthorization);
          expect(typeof profileId).toBe('string');

          await esClient.security.changePassword({ username, password: CHANGED_PASSWORD });

          // Kibana authenticates an HTTP request before it resolves the profile.
          expect(await getProfileOverHttp(apiClient, oldAuthorization)).toHaveStatusCode(401);
          // The cached profile ID still names the user the old password belonged to.
          expect(await resolveOnFakeRequest(apiClient, oldAuthorization)).toStrictEqual({
            profileId,
          });
          // A lookup checks the credentials, so a password that was never cached resolves nothing.
          expect(
            await resolveOnFakeRequest(apiClient, basicAuthorization(username, 'never-used'))
          ).toStrictEqual({ profileId: null });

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
      'caches the profile ID of a Stack API key after the key is invalidated',
      async ({ apiClient, esClient }) => {
        const username = 'test_cached_profile_id_api_key';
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
            api_key: { name: 'test_cached_profile_id' },
          });
          const authorization = `ApiKey ${apiKey.encoded}`;

          expect(await resolveOnFakeRequest(apiClient, authorization)).toStrictEqual({ profileId });
          const response = await getProfileOverHttp(apiClient, authorization);
          expect(response).toHaveStatusCode(200);
          expect(response.body.uid).toBe(profileId);

          await esClient.security.invalidateApiKey({ ids: [apiKey.id] });

          // Kibana authenticates an HTTP request before it resolves the profile.
          expect(await getProfileOverHttp(apiClient, authorization)).toHaveStatusCode(401);
          // The cached profile ID still names the owner, which also shows that the key was not
          // looked up again: a lookup would fail now.
          expect(await resolveOnFakeRequest(apiClient, authorization)).toStrictEqual({ profileId });
        } finally {
          await esClient.security.invalidateApiKey({ username });
          await esClient.security.deleteUser({ username });
        }
      }
    );

    apiTest(
      'resolves a Stack API key once its owner gets a profile',
      async ({ apiClient, esClient }) => {
        // Elasticsearch keeps a profile after its user is deleted, so each attempt needs a user that
        // never had one.
        const username = `test_cached_profile_id_new_owner_${randomUUID()}`;
        await esClient.security.putUser({ username, password: PASSWORD, roles: [ROLE_NAME] });

        try {
          const apiKey = await esClient.security.grantApiKey({
            grant_type: 'password',
            username,
            password: PASSWORD,
            api_key: { name: 'test_cached_profile_id' },
          });
          const authorization = `ApiKey ${apiKey.encoded}`;

          // The owner has never logged in, so there is no profile to resolve, and nothing is
          // cached.
          expect(await resolveOnFakeRequest(apiClient, authorization)).toStrictEqual({
            profileId: null,
          });

          const { profileId } = await resolveOnFakeRequest(
            apiClient,
            basicAuthorization(username, PASSWORD)
          );
          expect(typeof profileId).toBe('string');
          expect(await resolveOnFakeRequest(apiClient, authorization)).toStrictEqual({ profileId });
        } finally {
          await esClient.security.invalidateApiKey({ username });
          await esClient.security.deleteUser({ username });
        }
      }
    );
  }
);

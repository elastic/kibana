/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getPlaywrightTagsFor, test } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';

const INTERNAL_HEADERS = {
  'kbn-xsrf': 'scout',
  'x-elastic-internal-origin': 'kibana',
} as const;

const USER_PREFIXES = ['one', 'two', 'three'] as const;
const USER_PASSWORD = 'changeme';
// Name of the basic provider in the `default` server config set.
const BASIC_PROVIDER_NAME = 'cloud-basic';

const getUsername = (userPrefix: string) => `user_${userPrefix}`;
const getInitials = (userPrefix: string) => userPrefix.slice(0, 2);

interface HttpResponse {
  status(): number;
  text(): Promise<string>;
}

const ensureOk = async (response: HttpResponse, action: string): Promise<void> => {
  if (response.status() !== 200) {
    throw new Error(`Failed to ${action}: ${response.status()} ${await response.text()}`);
  }
};

// The `user_profiles` server config set only runs locally: it loads the `test_endpoints` plugin,
// which is not available on Cloud.
test.describe(
  'User Profiles client side APIs',
  { tag: getPlaywrightTagsFor('stateful', 'classic', 'local') },
  () => {
    const userProfileUids: string[] = [];

    test.beforeAll(async ({ esClient, kbnUrl, playwright }) => {
      // 1. Create test users.
      for (const userPrefix of USER_PREFIXES) {
        await esClient.security.putUser({
          username: getUsername(userPrefix),
          password: USER_PASSWORD,
          roles: [`role_${userPrefix}`],
        });
      }

      // 2. Activate user profiles and update data. Each user gets its own request context, so the
      // session cookie from the login request is sent with the user profile requests.
      for (const userPrefix of USER_PREFIXES) {
        const userContext = await playwright.request.newContext({
          extraHTTPHeaders: INTERNAL_HEADERS,
        });
        try {
          const loginResponse = await userContext.post(kbnUrl.get('/internal/security/login'), {
            data: {
              providerType: 'basic',
              providerName: BASIC_PROVIDER_NAME,
              currentURL: '/',
              params: { username: getUsername(userPrefix), password: USER_PASSWORD },
            },
          });
          await ensureOk(loginResponse, `log in as ${getUsername(userPrefix)}`);

          const updateResponse = await userContext.post(
            kbnUrl.get('/internal/security/user_profile/_data'),
            { data: { avatar: { initials: getInitials(userPrefix) } } }
          );
          await ensureOk(updateResponse, `update the profile of ${getUsername(userPrefix)}`);

          const profileResponse = await userContext.get(
            kbnUrl.get('/internal/security/user_profile')
          );
          await ensureOk(profileResponse, `get the profile of ${getUsername(userPrefix)}`);

          const { uid } = (await profileResponse.json()) as { uid: string };
          userProfileUids.push(uid);
        } finally {
          await userContext.dispose();
        }
      }
    });

    test.beforeEach(async ({ pageObjects, config }) => {
      await pageObjects.login.loginWithUsernamePassword(config.auth.username, config.auth.password);
    });

    test.afterAll(async ({ esClient }) => {
      for (const userPrefix of USER_PREFIXES) {
        await esClient.security.deleteUser(
          { username: getUsername(userPrefix) },
          { ignore: [404] }
        );
      }
    });

    test('can retrieve own user profile and user profiles for other users', async ({
      page,
      kbnUrl,
      config,
    }) => {
      const appUrl = kbnUrl.app('user_profiles_app');
      const currentUserProfile = page.testSubj.locator(
        'testEndpointsUserProfilesAppCurrentUserProfile'
      );

      // The app reads the profiles once, when it mounts. After login, Kibana enters the default space
      // and stores it in the profile without waiting for the write, so wait until the profile has it.
      await expect
        .poll(async () => {
          const response = await page.request.get(
            kbnUrl.get('/internal/security/user_profile', { params: { dataPath: 'userSettings' } }),
            { headers: INTERNAL_HEADERS }
          );
          return response.ok()
            ? ((await response.json()) as { data: unknown }).data
            : response.status();
        })
        .toStrictEqual({
          userSettings: { lastSelectedSpaceId: 'default', rememberSelectedSpace: true },
        });

      await page.goto(`${appUrl}?${userProfileUids.map((uid) => `uid=${uid}`).join('&')}`);
      await expect(page).toHaveURL((url) => url.pathname === new URL(appUrl).pathname);
      await expect(currentUserProfile).toHaveText(
        `${config.auth.username}:{"userSettings":{"lastSelectedSpaceId":"default","rememberSelectedSpace":true}}`
      );

      for (const userPrefix of USER_PREFIXES) {
        const username = getUsername(userPrefix);
        await expect(
          page.testSubj.locator(`testEndpointsUserProfilesAppUserProfile_${username}`)
        ).toHaveText(
          `${username}:{"avatar":{"color":null,"initials":"${getInitials(
            userPrefix
          )}","imageUrl":null}}`
        );
      }
    });
  }
);

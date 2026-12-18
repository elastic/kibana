/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/ui';

import {
  ANONYMOUS_USER,
  getAuthenticationProvider,
  LOGIN_TIMEOUT_MS,
  SAML1_REALM_NAME,
  test,
  USERS_MANAGEMENT_PATH,
} from '../fixtures';

const withHint = (providerName: string) =>
  `${USERS_MANAGEMENT_PATH}?auth_provider_hint=${providerName}`;

test.describe(
  'Login selector - authentication provider hint',
  { tag: ['@local-stateful-classic'] },
  () => {
    test.beforeAll(async ({ esClient }) => {
      await esClient.security.putRoleMapping({
        name: SAML1_REALM_NAME,
        roles: ['superuser'],
        enabled: true,
        rules: { field: { 'realm.name': SAML1_REALM_NAME } },
      });
      await esClient.security.putUser({
        username: ANONYMOUS_USER.username,
        password: ANONYMOUS_USER.password,
        roles: ['superuser'],
        full_name: 'Guest',
      });
    });

    test.beforeEach(async ({ pageObjects }) => {
      await pageObjects.loginSelector.goto();
    });

    test.afterAll(async ({ esClient }) => {
      await esClient.security.deleteUser({ username: ANONYMOUS_USER.username }, { ignore: [404] });
      await esClient.security.deleteRoleMapping({ name: SAML1_REALM_NAME }, { ignore: [404] });
    });

    test('automatically activates Login Form preserving original URL', async ({
      page,
      pageObjects,
      kbnUrl,
    }) => {
      const { loginSelector } = pageObjects;

      await page.goto(kbnUrl.get(withHint('basic1')));
      await page.waitForURL(/\/login\?.*next=/);

      // The hint opens the Login Form without a click on the basic provider card.
      await loginSelector.waitForForm();
      await expect(loginSelector.selector).toBeHidden();
      await loginSelector.submitForm();

      expect(new URL(page.url()).pathname).toBe(USERS_MANAGEMENT_PATH);
      expect(await getAuthenticationProvider(page, kbnUrl)).toStrictEqual({
        type: 'basic',
        name: 'basic1',
      });
    });

    test('automatically login with SSO preserving original URL', async ({ page, kbnUrl }) => {
      await page.goto(kbnUrl.get(withHint('saml1')));
      await page.waitForURL((url) => url.pathname === USERS_MANAGEMENT_PATH, {
        timeout: LOGIN_TIMEOUT_MS,
      });

      expect(await getAuthenticationProvider(page, kbnUrl)).toStrictEqual({
        type: 'saml',
        name: 'saml1',
      });
    });

    test('re-initiates SSO handshake even with unauthenticated session', async ({
      page,
      kbnUrl,
    }) => {
      const idpPage = page.testSubj.locator('idp-page');

      // 1. The `saml_never` IdP never completes the handshake, so the session cookie points to an
      // intermediate unauthenticated session. The IdP counts the attempts for the whole server.
      await page.goto(kbnUrl.get(withHint('saml_never')));
      await expect(idpPage).toContainText(/Attempt #\d+/, { timeout: LOGIN_TIMEOUT_MS });
      const [idpPageText] = await idpPage.allTextContents();
      const firstAttempt = Number(idpPageText.match(/Attempt #(\d+)/)?.[1]);

      // 2. Open the same URL again: Kibana still redirects to the IdP.
      await page.goto(kbnUrl.get(withHint('saml_never')));
      await expect(idpPage).toContainText(`Attempt #${firstAttempt + 1}`, {
        timeout: LOGIN_TIMEOUT_MS,
      });

      // 3. Another SSO provider can still log the user in.
      await page.goto(kbnUrl.get(withHint('saml1')));
      await page.waitForURL((url) => url.pathname === USERS_MANAGEMENT_PATH, {
        timeout: LOGIN_TIMEOUT_MS,
      });

      expect(await getAuthenticationProvider(page, kbnUrl)).toStrictEqual({
        type: 'saml',
        name: 'saml1',
      });
    });

    test('can login anonymously preserving original URL', async ({ page, kbnUrl }) => {
      await page.goto(kbnUrl.get(withHint('anonymous1')));
      await page.waitForURL((url) => url.pathname === USERS_MANAGEMENT_PATH, {
        timeout: LOGIN_TIMEOUT_MS,
      });

      expect(await getAuthenticationProvider(page, kbnUrl)).toStrictEqual({
        type: 'anonymous',
        name: 'anonymous1',
      });
    });
  }
);

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/ui';

import {
  ANONYMOUS_USER,
  basicAuthorization,
  INVALID_TARGET_URLS,
  LOGIN_FAILED_TOAST_TITLE,
  LOGIN_HELP_TEXT,
  SAML1_REALM_NAME,
  test,
  USERS_MANAGEMENT_PATH,
} from '../fixtures';

const ADMIN_USER = { username: 'admin_user', password: 'change_me' } as const;

// Every invalid target URL needs a full login and logout.
const RESET_TARGET_URL_TEST_TIMEOUT_MS = 180_000;

test.describe('Login selector - basic functionality', { tag: ['@local-stateful-classic'] }, () => {
  test.beforeAll(async ({ esClient }) => {
    await esClient.security.putRoleMapping({
      name: SAML1_REALM_NAME,
      roles: ['superuser'],
      enabled: true,
      rules: { field: { 'realm.name': SAML1_REALM_NAME } },
    });
    await esClient.security.putUser({
      username: ADMIN_USER.username,
      password: ADMIN_USER.password,
      roles: ['kibana_admin'],
      full_name: 'Admin',
    });
    // Anonymous login must fail until a spec creates the anonymous user.
    await esClient.security.deleteUser({ username: ANONYMOUS_USER.username }, { ignore: [404] });
  });

  test.beforeEach(async ({ pageObjects }) => {
    await pageObjects.loginSelector.goto();
  });

  test.afterAll(async ({ esClient }) => {
    await esClient.security.deleteUser({ username: ADMIN_USER.username }, { ignore: [404] });
    await esClient.security.deleteRoleMapping({ name: SAML1_REALM_NAME }, { ignore: [404] });
  });

  test('can login with Login Form preserving original URL', async ({
    page,
    pageObjects,
    kbnUrl,
  }) => {
    await page.goto(kbnUrl.get(USERS_MANAGEMENT_PATH));
    await page.waitForURL(/\/login\?.*next=/);

    await pageObjects.loginSelector.login('basic', 'basic1');

    expect(new URL(page.url()).pathname).toBe(USERS_MANAGEMENT_PATH);
  });

  test('can login with Login Form resetting target URL', async ({ page, pageObjects, kbnUrl }) => {
    test.setTimeout(RESET_TARGET_URL_TEST_TIMEOUT_MS);

    for (const targetURL of INVALID_TARGET_URLS) {
      await test.step(`ignores next=${JSON.stringify(targetURL)}`, async () => {
        await page.goto(kbnUrl.get(`/login?next=${encodeURIComponent(targetURL)}`));
        await page.waitForURL(/\/login\?.*next=/);

        await pageObjects.loginSelector.login('basic', 'basic1');

        expect(new URL(page.url()).pathname).toBe('/app/home');
        await pageObjects.loginSelector.logout();
      });
    }
  });

  test('can login with SSO preserving original URL', async ({ page, pageObjects, kbnUrl }) => {
    await page.goto(kbnUrl.get(USERS_MANAGEMENT_PATH));
    await page.waitForURL(/\/login\?.*next=/);

    await pageObjects.loginSelector.login('saml', 'saml1');

    expect(new URL(page.url()).pathname).toBe(USERS_MANAGEMENT_PATH);
  });

  test('can login anonymously preserving original URL', async ({
    page,
    pageObjects,
    kbnUrl,
    esClient,
  }) => {
    await page.goto(kbnUrl.get(USERS_MANAGEMENT_PATH));
    await page.waitForURL(/\/login\?.*next=/);

    await esClient.security.putUser({
      username: ANONYMOUS_USER.username,
      password: ANONYMOUS_USER.password,
      roles: ['superuser'],
      full_name: 'Guest',
    });
    try {
      await pageObjects.loginSelector.login('anonymous', 'anonymous1');

      expect(new URL(page.url()).pathname).toBe(USERS_MANAGEMENT_PATH);
    } finally {
      await esClient.security.deleteUser({ username: ANONYMOUS_USER.username }, { ignore: [404] });
    }
  });

  test('can login after `Unauthorized` error after request authentication preserving original URL', async ({
    page,
    pageObjects,
    kbnUrl,
    authenticationAppUnauthorized,
  }) => {
    const { loginSelector } = pageObjects;
    const authenticationApp = page.testSubj.locator('testEndpointsAuthenticationApp');

    await authenticationAppUnauthorized.enable();
    await loginSelector.login('basic', 'basic1');
    await page.goto(kbnUrl.get('/authentication/app?one=two'));

    await loginSelector.waitForSelector();
    await expect(loginSelector.errorMessage).toContainText('Try logging in again');

    // Stop the simulation before the new login, which must reach the app. If the test fails
    // before this line, the fixture teardown stops it.
    await authenticationAppUnauthorized.disable();

    // The test app is chromeless, so wait for the app instead of Kibana chrome.
    await loginSelector.login('basic', 'basic1', { expectedResult: authenticationApp });
    await expect(authenticationApp).toBeEnabled();

    const currentURL = new URL(page.url());
    expect(`${currentURL.pathname}${currentURL.search}`).toBe('/authentication/app?one=two');
  });

  test('can login after `Unauthorized` error during request authentication preserving original URL', async ({
    page,
    pageObjects,
    kbnUrl,
    esClient,
  }) => {
    const { loginSelector } = pageObjects;
    const authenticationApp = page.testSubj.locator('testEndpointsAuthenticationApp');

    // 1. Open the test app to make sure that the user is properly authenticated.
    await page.goto(kbnUrl.get('/authentication/app?one=two'));
    await loginSelector.login('basic', 'basic1', {
      credentials: ADMIN_USER,
      expectedResult: authenticationApp,
    });
    expect(new URL(page.url()).pathname).toBe('/authentication/app');

    // 2. Disable the user and reload the page, so that authentication fails.
    await esClient.security.disableUser({ username: ADMIN_USER.username });
    try {
      await page.reload();
      await loginSelector.waitForSelector();
      await expect(loginSelector.errorMessage).not.toBeEmpty();
    } finally {
      await esClient.security.enableUser({ username: ADMIN_USER.username });
    }

    // 3. Log in again with the enabled user.
    await loginSelector.login('basic', 'basic1', {
      credentials: ADMIN_USER,
      expectedResult: authenticationApp,
    });
    expect(new URL(page.url()).pathname).toBe('/authentication/app');
  });

  test('should show toast with error if SSO fails', async ({ pageObjects }) => {
    await pageObjects.loginSelector.selectLoginMethod('saml', 'unknown_saml');

    await pageObjects.toasts.waitFor();
    expect(await pageObjects.toasts.getHeaderText()).toBe(LOGIN_FAILED_TOAST_TITLE);
    await pageObjects.toasts.closeAll();

    await expect(pageObjects.loginSelector.selector).toBeVisible();
  });

  test('should show toast with error if anonymous login fails', async ({ pageObjects }) => {
    await pageObjects.loginSelector.selectLoginMethod('anonymous', 'anonymous1');

    await pageObjects.toasts.waitFor();
    expect(await pageObjects.toasts.getHeaderText()).toBe(LOGIN_FAILED_TOAST_TITLE);
    await pageObjects.toasts.closeAll();

    await expect(pageObjects.loginSelector.selector).toBeVisible();
  });

  test('can go to Login Form and return back to Selector', async ({ pageObjects }) => {
    const { loginSelector } = pageObjects;

    await loginSelector.selectLoginMethod('basic', 'basic1');
    await expect(loginSelector.usernameInput).toBeVisible();
    await expect(loginSelector.selector).toBeHidden();

    await loginSelector.backToSelectorLink.click();
    await expect(loginSelector.selector).toBeVisible();
    await expect(loginSelector.usernameInput).toBeHidden();

    await loginSelector.login('saml', 'saml1');
  });

  test('can show Login Help from both Login Selector and Login Form', async ({ pageObjects }) => {
    const { loginSelector } = pageObjects;

    await test.step('show Login Help from Login Selector', async () => {
      await loginSelector.helpLink.click();
      await expect(loginSelector.help).toHaveText(LOGIN_HELP_TEXT);

      await loginSelector.backToLoginLink.click();
      await expect(loginSelector.selector).toBeVisible();
    });

    await test.step('show Login Help from Login Form', async () => {
      await loginSelector.selectLoginMethod('basic', 'basic1');
      await expect(loginSelector.usernameInput).toBeVisible();
      await loginSelector.helpLink.click();
      await expect(loginSelector.help).toHaveText(LOGIN_HELP_TEXT);

      await loginSelector.backToLoginLink.click();
      await expect(loginSelector.usernameInput).toBeVisible();
    });

    await test.step('show Login Help from Login Selector again', async () => {
      await loginSelector.backToSelectorLink.click();
      await expect(loginSelector.selector).toBeVisible();
      await loginSelector.helpLink.click();
      await expect(loginSelector.help).toHaveText(LOGIN_HELP_TEXT);

      await loginSelector.backToLoginLink.click();
      await expect(loginSelector.selector).toBeVisible();
    });
  });

  test('correctly handles unexpected post-authentication errors', async ({
    page,
    pageObjects,
    kbnUrl,
    config,
    request,
  }) => {
    const { loginSelector } = pageObjects;
    const headers = { Authorization: basicAuthorization(config.auth) };
    const expectStatus = async (path: string, status: number) => {
      const response = await request.get(kbnUrl.get(path), { headers, maxRedirects: 0 });
      expect(response.status()).toBe(status);
    };

    await loginSelector.login('basic', 'basic1');

    // A route that is not part of an authentication flow returns its own errors, except `401`.
    await expectStatus('/authentication/app/not_auth_flow', 200);
    await expectStatus('/authentication/app/not_auth_flow?statusCode=400', 400);
    await expectStatus('/authentication/app/not_auth_flow?statusCode=500', 500);
    await page.goto(kbnUrl.get('/authentication/app/not_auth_flow?statusCode=401'));
    await loginSelector.waitForSelector();

    // A route that is part of an authentication flow sends the user to the login page on errors.
    await expectStatus('/authentication/app/auth_flow', 200);
    await page.goto(kbnUrl.get('/authentication/app/auth_flow?statusCode=400'));
    await loginSelector.waitForSelector();

    await page.goto(kbnUrl.get('/authentication/app/auth_flow?statusCode=500'));
    await loginSelector.waitForSelector();
  });

  test('correctly hides login selector with different origin configuration', async ({
    pageObjects,
  }) => {
    const { loginSelector } = pageObjects;

    // Providers whose origins include the test origin, and a provider without any origin.
    await expect(loginSelector.card('saml', 'saml1')).toBeVisible();
    await expect(loginSelector.card('saml', 'unknown_saml')).toBeVisible();
    await expect(loginSelector.card('saml', 'saml_never')).toBeVisible();

    // Providers whose origins exclude the test origin.
    await expect(loginSelector.card('saml', 'saml_hidden')).toHaveCount(0);
    await expect(loginSelector.card('saml', 'saml_hidden_2')).toHaveCount(0);
  });
});

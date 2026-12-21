/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutTestFixtures, ScoutWorkerFixtures } from '@kbn/scout';
import { test as baseTest } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';

import type { AuthenticationAppUnauthorizedFixtures } from './authentication_flows';
import { authenticationAppUnauthorizedFixture, INVALID_TARGET_URLS } from './authentication_flows';

const LOGIN_TIMEOUT_MS = 20_000;

// Include the transport in the title so Scout assigns distinct IDs to the two runs of each spec.
export const protocol = process.env.SCOUT_URL_CAPTURE_PROTOCOL === 'http' ? 'HTTP' : 'HTTP/2';

export const test = baseTest.extend<
  ScoutTestFixtures & AuthenticationAppUnauthorizedFixtures,
  ScoutWorkerFixtures
>({
  authenticationAppUnauthorized: authenticationAppUnauthorizedFixture,
});

type BrowserFixtures = Pick<ScoutTestFixtures, 'page'> & Pick<ScoutWorkerFixtures, 'kbnUrl'>;

interface UrlCaptureCase {
  readonly title: string;
  readonly run: (
    fixtures: BrowserFixtures & AuthenticationAppUnauthorizedFixtures
  ) => Promise<void>;
}

export const urlCaptureHooks = (realmName: 'saml1' | 'oidc1') => ({
  beforeAll: async ({ esClient }: ScoutWorkerFixtures) => {
    await esClient.security.putRoleMapping({
      name: realmName,
      enabled: true,
      roles: ['superuser'],
      rules: { field: { 'realm.name': realmName } },
    });
  },
  afterEach: async ({ page, kbnUrl }: BrowserFixtures) => {
    await page.goto(kbnUrl.get('/logout'));
    await page.waitForURL(/\/security\/logged_out/);
  },
  afterAll: async ({ esClient }: ScoutWorkerFixtures) => {
    await esClient.security.deleteRoleMapping({ name: realmName }, { ignore: [404] });
  },
});

// Register these cases in each spec so CI can locate and skip the affected provider independently.
export const urlCaptureCases: readonly UrlCaptureCase[] = [
  {
    title: 'can login preserving original URL',
    run: async ({ page, kbnUrl }) => {
      await page.goto(kbnUrl.get('/app/management/security/users#some=hash-value'));
      await expect(page.testSubj.locator('userMenuButton')).toBeVisible({
        timeout: LOGIN_TIMEOUT_MS,
      });
      await expect(page).toHaveURL(
        (url) =>
          url.protocol === (protocol === 'HTTP/2' ? 'https:' : 'http:') &&
          `${url.pathname}${url.hash}` === '/app/management/security/users#some=hash-value'
      );
    },
  },
  {
    title: 'can login after `Unauthorized` error preserving original URL',
    run: async ({ page, kbnUrl, authenticationAppUnauthorized }) => {
      await authenticationAppUnauthorized.enable();
      await page.goto(kbnUrl.get('/authentication/app?one=two'));
      await expect(page.testSubj.locator('promptPage')).toBeVisible({ timeout: LOGIN_TIMEOUT_MS });
      await authenticationAppUnauthorized.disable();

      await page.testSubj.click('logInButton');
      await expect(page.testSubj.locator('testEndpointsAuthenticationApp')).toBeVisible({
        timeout: LOGIN_TIMEOUT_MS,
      });
      await expect(page).toHaveURL(
        (url) => `${url.pathname}${url.search}` === '/authentication/app?one=two'
      );
    },
  },
  ...INVALID_TARGET_URLS.map((targetURL): UrlCaptureCase => ({
    title: `resets invalid target URL ${JSON.stringify(targetURL)}`,
    run: async ({ page, kbnUrl }) => {
      await page.goto(
        kbnUrl.get(`/internal/security/capture-url?next=${encodeURIComponent(targetURL)}`)
      );
      await expect(page.testSubj.locator('userMenuButton')).toBeVisible({
        timeout: LOGIN_TIMEOUT_MS,
      });
      await expect(page).toHaveURL((url) => url.pathname === '/app/home');
    },
  })),
];

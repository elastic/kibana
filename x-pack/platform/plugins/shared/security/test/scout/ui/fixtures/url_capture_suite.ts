/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaUrl, ScoutPage, ScoutTestFixtures, ScoutWorkerFixtures } from '@kbn/scout';
import { test as baseTest } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';

import type { AuthenticationAppUnauthorizedFixtures } from './authentication_flows';
import { authenticationAppUnauthorizedFixture, INVALID_TARGET_URLS } from './authentication_flows';

export interface UrlCaptureSuiteOptions {
  /** Provider name for the suite title, such as `SAML`. */
  readonly providerTitle: string;
  /** Realm of the interactive provider with the lowest order in the server config set. */
  readonly realmName: string;
}

/** A login goes through the mock identity provider, so it can take longer than one assertion. */
const LOGIN_TIMEOUT_MS = 20_000;

/** The FTR allowed 120 s for these logins. Scout counts the hooks in the test timeout too. */
const INVALID_TARGET_URLS_TEST_TIMEOUT_MS = 180_000;

/**
 * The transport in the suite title. The `*_url_capture_http` Playwright configs set this variable before
 * the specs load. Scout builds test IDs from the file path and the title, so the two runs need
 * different titles.
 */
const getProtocol = (): 'HTTP' | 'HTTP/2' =>
  process.env.SCOUT_URL_CAPTURE_PROTOCOL === 'http' ? 'HTTP' : 'HTTP/2';

const test = baseTest.extend<
  ScoutTestFixtures & AuthenticationAppUnauthorizedFixtures,
  ScoutWorkerFixtures
>({
  authenticationAppUnauthorized: authenticationAppUnauthorizedFixture,
});

const logOut = async (page: ScoutPage, kbnUrl: KibanaUrl): Promise<void> => {
  await page.goto(kbnUrl.get('/logout'));
  await page.waitForURL(/\/security\/logged_out/);
};

const assertInvalidTargetIsReset = async (
  page: ScoutPage,
  kbnUrl: KibanaUrl,
  targetURL: string
): Promise<void> => {
  await page.goto(
    kbnUrl.get(`/internal/security/capture-url?next=${encodeURIComponent(targetURL)}`)
  );
  await expect(page.testSubj.locator('userMenuButton')).toBeVisible({ timeout: LOGIN_TIMEOUT_MS });
  await expect(page).toHaveURL((url) => url.pathname === '/app/home');
};

/**
 * Defines the URL capture cases for the interactive provider of the current server config set. Each
 * case starts unauthenticated, so Kibana logs the browser in through that provider. Scout checks
 * manifest freshness per module folder, so a change here alone does not refresh the manifests of the
 * `scout_*_url_capture*` modules.
 */
export const runUrlCaptureSuite = ({ providerTitle, realmName }: UrlCaptureSuiteOptions): void => {
  const protocol = getProtocol();
  const expectedUrlProtocol = protocol === 'HTTP/2' ? 'https:' : 'http:';

  test.describe(
    `${providerTitle} URL capture (${protocol})`,
    { tag: ['@local-stateful-classic'] },
    () => {
      test.beforeAll(async ({ esClient }) => {
        await esClient.security.putRoleMapping({
          name: realmName,
          enabled: true,
          roles: ['superuser'],
          rules: { field: { 'realm.name': realmName } },
        });
      });

      test.afterEach(async ({ page, kbnUrl }) => {
        await logOut(page, kbnUrl);
      });

      test.afterAll(async ({ esClient }) => {
        await esClient.security.deleteRoleMapping({ name: realmName }, { ignore: [404] });
      });

      test('can login preserving original URL', async ({ page, kbnUrl }) => {
        await page.goto(kbnUrl.get('/app/management/security/users#some=hash-value'));
        await expect(page.testSubj.locator('userMenuButton')).toBeVisible({
          timeout: LOGIN_TIMEOUT_MS,
        });

        await expect(page).toHaveURL(
          (url) => `${url.pathname}${url.hash}` === '/app/management/security/users#some=hash-value'
        );
        // Fails the run when the title names the wrong transport.
        expect(new URL(page.url()).protocol).toBe(expectedUrlProtocol);
      });

      test('can login after `Unauthorized` error preserving original URL', async ({
        page,
        kbnUrl,
        authenticationAppUnauthorized,
      }) => {
        await authenticationAppUnauthorized.enable();
        await page.goto(kbnUrl.get('/authentication/app?one=two'));
        await expect(page.testSubj.locator('promptPage')).toBeVisible({
          timeout: LOGIN_TIMEOUT_MS,
        });
        // Stop the simulation before the new login, which must reach the app. If the test fails
        // before this line, the fixture teardown stops it.
        await authenticationAppUnauthorized.disable();

        await page.testSubj.click('logInButton');
        await expect(page.testSubj.locator('testEndpointsAuthenticationApp')).toBeVisible({
          timeout: LOGIN_TIMEOUT_MS,
        });
        await expect(page).toHaveURL(
          (url) => `${url.pathname}${url.search}` === '/authentication/app?one=two'
        );
      });

      test('resets invalid target URL', async ({ page, kbnUrl }) => {
        test.setTimeout(INVALID_TARGET_URLS_TEST_TIMEOUT_MS);

        // Each later case logs out the session of the one before it. `afterEach` logs out the last.
        const [firstTargetURL, ...otherTargetURLs] = INVALID_TARGET_URLS;

        await test.step(`next=${JSON.stringify(firstTargetURL)}`, async () => {
          await assertInvalidTargetIsReset(page, kbnUrl, firstTargetURL);
        });

        for (const targetURL of otherTargetURLs) {
          await test.step(`next=${JSON.stringify(targetURL)}`, async () => {
            await logOut(page, kbnUrl);
            await assertInvalidTargetIsReset(page, kbnUrl, targetURL);
          });
        }
      });
    }
  );
};

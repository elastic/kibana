/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as setTimeoutAsync } from 'timers/promises';

import { getPlaywrightTagsFor, test } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';

// Matches `xpack.security.session.idleTimeout` in the `expired_session` server config set.
const IDLE_TIMEOUT_MS = 10_000;
// Wait a bit longer than the idle timeout so that the session has surely expired.
const SESSION_EXPIRY_WAIT_MS = IDLE_TIMEOUT_MS + 1_000;
// The spec waits out the idle timeout, so it needs more time than the default.
const TEST_TIMEOUT_MS = 90_000;

// The `expired_session` server config set only runs locally: the short idle timeout and the
// provider setup are not available on Cloud.
test.describe(
  'Expired session',
  { tag: getPlaywrightTagsFor('stateful', 'classic', 'local') },
  () => {
    test('should attach msg=SESSION_IDLE_TIMEOUT to the redirect URL when redirecting to /login if the session has expired due to idle timeout', async ({
      page,
      pageObjects,
      kbnUrl,
      config,
    }) => {
      test.setTimeout(TEST_TIMEOUT_MS);

      await test.step('log in with the basic provider through the Login Selector', async () => {
        await page.addInitScript(() => {
          window.localStorage.setItem('home:welcome:show', 'false');
        });
        await page.goto(kbnUrl.get('/login'));
        await expect(page.testSubj.locator('loginSelector')).toBeVisible();
        await expect(page.testSubj.locator('loginCard-basic/basic1')).toBeVisible();
        // Opens `/login` again, selects the only basic provider card and submits the form.
        await pageObjects.login.loginWithUsernamePassword(
          config.auth.username,
          config.auth.password
        );
        await expect(page.testSubj.locator('userMenuAvatar')).toBeVisible();
      });

      await test.step('let the session expire with Kibana closed', async () => {
        // Kibana logs the user out on its own 5 seconds before the idle timeout. To check what happens
        // when it does not, leave Kibana so that it no longer runs in the browser.
        await page.goto('about:blank');
        await setTimeoutAsync(SESSION_EXPIRY_WAIT_MS);
      });

      await test.step('navigating to Kibana redirects to /login with the expiration reason', async () => {
        await page.goto(kbnUrl.app('home'));
        await page.waitForURL((url) => url.pathname === new URL(kbnUrl.get('/login')).pathname);

        const currentUrl = new URL(page.url());
        expect(currentUrl.pathname).toBe(new URL(kbnUrl.get('/login')).pathname);
        expect(currentUrl.searchParams.get('msg')).toBe('SESSION_IDLE_TIMEOUT');

        await expect(page.testSubj.locator('loginInfoMessage')).toHaveText(
          'Your session has timed out due to inactivity. Please log in again.'
        );
      });
    });
  }
);

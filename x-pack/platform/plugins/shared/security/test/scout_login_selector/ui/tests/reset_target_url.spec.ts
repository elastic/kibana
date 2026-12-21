/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/ui';

import { INVALID_TARGET_URLS, test } from '../fixtures';

test.describe('Login selector - login form', { tag: ['@local-stateful-classic'] }, () => {
  test.afterEach(async ({ pageObjects }) => {
    await pageObjects.loginSelector.logout();
  });

  for (const targetURL of INVALID_TARGET_URLS) {
    test(`resets invalid target URL ${JSON.stringify(targetURL)}`, async ({
      page,
      pageObjects,
      kbnUrl,
    }) => {
      await page.goto(kbnUrl.get(`/login?next=${encodeURIComponent(targetURL)}`));
      await page.waitForURL(/\/login\?.*next=/);
      await pageObjects.loginSelector.login('basic', 'basic1');
      await expect(page).toHaveURL((url) => url.pathname === '/app/home');
    });
  }
});

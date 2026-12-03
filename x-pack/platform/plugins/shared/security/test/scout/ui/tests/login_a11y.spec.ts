/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';

import { test } from '../fixtures';

test.describe('Security - Login page accessibility', { tag: tags.stateful.classic }, () => {
  const username = `scout-login-a11y-${randomUUID()}`;
  const password = randomUUID();

  test.beforeAll(async ({ esClient }) => {
    await esClient.security.putUser({ username, password, roles: ['superuser'] });
  });

  test.afterAll(async ({ esClient }) => {
    await esClient.security.deleteUser({ username }, { ignore: [404] });
  });

  test('login and logout states have no accessibility violations', async ({
    page,
    pageObjects,
  }) => {
    const { login, home } = pageObjects;

    await test.step('login form', async () => {
      await login.goto();
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
    });

    await test.step('login error message', async () => {
      await login.usernameInput.fill('wrong-user');
      await login.passwordInput.fill('wrong-password');
      await login.submitButton.click();
      await page.testSubj.locator('loginErrorMessage').waitFor({ state: 'visible' });
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
    });

    await test.step('logged-in home page', async () => {
      await login.loginWithUsernamePassword(username, password);
      await home.goto();
      await page.testSubj.locator('userMenuAvatar').waitFor({ state: 'visible' });
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
    });

    await test.step('logged-out message', async () => {
      await page.testSubj.locator('userMenuAvatar').click();
      await page.testSubj.locator('logoutLink').click();
      await page.testSubj.locator('loginInfoMessage').waitFor({ state: 'visible' });
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
    });
  });
});

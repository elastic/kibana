/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';

import { test, testData } from '../fixtures';

test.describe('Security - Users management accessibility', { tag: tags.stateful.classic }, () => {
  const username = `a11y-user-${randomUUID()}`;

  test.beforeAll(async ({ esClient }) => {
    await esClient.security.putUser({ username, password: 'changeme', roles: ['editor'] });
  });

  test.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginWithCustomRole(testData.MANAGE_SECURITY_ROLE);
  });

  test.afterAll(async ({ esClient }) => {
    await esClient.security.deleteUser({ username }, { ignore: [404] });
  });

  test('users list states have no accessibility violations', async ({ page, pageObjects }) => {
    const { securityUsers } = pageObjects;
    await securityUsers.goto();

    await test.step('users list', async () => {
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
    });

    await test.step('reserved users toggled', async () => {
      const { showReservedUsersSwitch } = securityUsers;
      const initialState = await showReservedUsersSwitch.getAttribute('aria-checked');
      const toggledState = initialState === 'true' ? 'false' : 'true';
      await showReservedUsersSwitch.click();
      await showReservedUsersSwitch
        .and(page.locator(`[aria-checked="${toggledState}"]`))
        .waitFor({ state: 'visible' });
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
      await showReservedUsersSwitch.click();
      await showReservedUsersSwitch
        .and(page.locator(`[aria-checked="${initialState}"]`))
        .waitFor({ state: 'visible' });
    });

    await test.step('search with query', async () => {
      await securityUsers.searchUsersInput.fill('test');
      await securityUsers.searchUsersInput.press('Enter');
      await page.waitForURL((url) => url.searchParams.get('q') === 'test');
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
    });

    await test.step('user row selected', async () => {
      const row = await securityUsers.findUserRow(username);
      await row.locator(`[data-test-subj="checkboxSelectRow-${username}"]`).click();
      await securityUsers.deleteUserButton.waitFor({ state: 'visible' });
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
    });

    await test.step('delete user confirm modal', async () => {
      await securityUsers.deleteUserButton.click();
      const cancelButton = page.testSubj.locator('confirmModalCancelButton');
      await cancelButton.waitFor({ state: 'visible' });
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
      await cancelButton.click();
      await cancelButton.waitFor({ state: 'hidden' });
    });
  });

  test('create user form has no accessibility violations', async ({ page, pageObjects }) => {
    const { securityUsers } = pageObjects;
    await securityUsers.goto();
    await securityUsers.clickCreateNewUser();

    await test.step('create user form', async () => {
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
    });

    await test.step('roles combo box open', async () => {
      const roleOptions = await page.components.comboBox('rolesDropdown').getAllVisibleOptions();
      expect(roleOptions.length).toBeGreaterThan(0);
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
      await page.keyboard.press('Escape');
    });
  });

  test('edit user page has no accessibility violations', async ({ page, pageObjects }) => {
    const { securityUsers } = pageObjects;
    await securityUsers.goto();
    await securityUsers.clickUserByName(username);

    await test.step('edit user page', async () => {
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
    });

    await test.step('change password modal', async () => {
      await securityUsers.openChangePasswordModal();
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
      const cancelButton = page.testSubj.locator('changePasswordFormCancelButton');
      await cancelButton.click();
      await cancelButton.waitFor({ state: 'hidden' });
    });

    await test.step('deactivate user confirm modal', async () => {
      await securityUsers.openDeactivateUserModal();
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
      const cancelButton = page.testSubj.locator('confirmModalCancelButton');
      await cancelButton.click();
      await cancelButton.waitFor({ state: 'hidden' });
    });
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';

import { test, testData } from '../fixtures';

test.describe('Role Description', { tag: tags.stateful.classic }, () => {
  test.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginWithCustomRole(testData.MANAGE_SECURITY_ROLE);
  });

  test.afterEach(async ({ esClient }) => {
    await esClient.security.deleteRole({ name: 'a-role-with-description' }).catch(() => {});
    await esClient.security.deleteRole({ name: 'a-role-without-description' }).catch(() => {});
  });

  test('Can create role with description', async ({ pageObjects, page }) => {
    await pageObjects.securityRoles.goto();
    await pageObjects.securityRoles.clickCreateNewRole();
    await pageObjects.securityRoles.roleFormNameInput.fill('a-role-with-description');
    await page.testSubj.locator('roleFormDescriptionInput').fill('role description');
    await pageObjects.securityRoles.saveRole();

    const row = await pageObjects.securityRoles.findRoleRow('a-role-with-description');
    const columnDescription = row.locator(
      '[data-test-subj="roleRowDescription-a-role-with-description"]'
    );
    await expect(columnDescription).toHaveText('role description');

    await pageObjects.securityRoles.clickEditRole('a-role-with-description');
    await expect(pageObjects.securityRoles.roleFormNameInput).toHaveValue(
      'a-role-with-description'
    );
    await expect(page.testSubj.locator('roleFormDescriptionInput')).toHaveValue('role description');
    await pageObjects.securityRoles.cancelRole();
  });

  test('Can create role without description', async ({ pageObjects, page }) => {
    await pageObjects.securityRoles.goto();
    await pageObjects.securityRoles.clickCreateNewRole();
    await pageObjects.securityRoles.roleFormNameInput.fill('a-role-without-description');
    await pageObjects.securityRoles.saveRole();

    await pageObjects.securityRoles.clickEditRole('a-role-without-description');
    await expect(pageObjects.securityRoles.roleFormNameInput).toHaveValue(
      'a-role-without-description'
    );
    await expect(page.testSubj.locator('roleFormDescriptionInput')).toHaveValue('');
    await pageObjects.securityRoles.cancelRole();
  });
});

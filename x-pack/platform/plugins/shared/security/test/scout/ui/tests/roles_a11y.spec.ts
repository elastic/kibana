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

test.describe('Security - Roles management accessibility', { tag: tags.stateful.classic }, () => {
  const esRoleName = `a11y-es-role-${randomUUID()}`;
  const kibanaRoleName = `a11y-kibana-role-${randomUUID()}`;

  test.beforeAll(async ({ esClient, kbnClient }) => {
    await esClient.security.putRole({ name: esRoleName, cluster: [], indices: [] });
    await kbnClient.request({
      method: 'PUT',
      path: `/api/security/role/${kibanaRoleName}`,
      body: {
        elasticsearch: { cluster: [], indices: [] },
        kibana: [{ base: [], feature: { dashboard: ['all'] }, spaces: ['*'] }],
      },
    });
  });

  test.afterAll(async ({ esClient }) => {
    await esClient.security.deleteRole({ name: esRoleName }, { ignore: [404] });
    await esClient.security.deleteRole({ name: kibanaRoleName }, { ignore: [404] });
  });

  test('roles list states have no accessibility violations', async ({
    browserAuth,
    page,
    pageObjects,
  }) => {
    await browserAuth.loginWithCustomRole(testData.MANAGE_SECURITY_ROLE);
    const { securityRoles } = pageObjects;
    await securityRoles.goto();

    await test.step('roles list', async () => {
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
    });

    await test.step('reserved roles toggled', async () => {
      const { showReservedRolesSwitch } = securityRoles;
      const initialState = await showReservedRolesSwitch.getAttribute('aria-checked');
      const toggledState = initialState === 'true' ? 'false' : 'true';
      await showReservedRolesSwitch.click();
      await showReservedRolesSwitch
        .and(page.locator(`[aria-checked="${toggledState}"]`))
        .waitFor({ state: 'visible' });
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
      await showReservedRolesSwitch.click();
      await showReservedRolesSwitch
        .and(page.locator(`[aria-checked="${initialState}"]`))
        .waitFor({ state: 'visible' });
    });

    await test.step('search with query', async () => {
      const row = await securityRoles.findRoleRow(kibanaRoleName);
      await row.waitFor({ state: 'visible' });
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
    });

    await test.step('role row selected', async () => {
      const row = await securityRoles.findRoleRow(esRoleName);
      await row.locator(`[data-test-subj="checkboxSelectRow-${esRoleName}"]`).click();
      await securityRoles.deleteRoleButton.waitFor({ state: 'visible' });
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
    });

    await test.step('delete role confirm modal', async () => {
      await securityRoles.deleteRoleButton.click();
      const cancelButton = page.testSubj.locator('confirmModalCancelButton');
      await cancelButton.waitFor({ state: 'visible' });
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
      await cancelButton.click();
      await cancelButton.waitFor({ state: 'hidden' });
    });
  });

  test('create role form has no accessibility violations', async ({
    browserAuth,
    page,
    pageObjects,
  }) => {
    await browserAuth.loginWithCustomRole(testData.MANAGE_SECURITY_ROLE);
    const { securityRoles } = pageObjects;
    await securityRoles.goto();
    await securityRoles.clickCreateNewRole();

    await test.step('create role form', async () => {
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
    });

    await test.step('cluster privileges combo box open', async () => {
      const clusterPrivileges = await page.components
        .comboBox('cluster-privileges-combobox')
        .getAllVisibleOptions();
      expect(clusterPrivileges.length).toBeGreaterThan(0);
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
      await page.keyboard.press('Escape');
    });

    await test.step('field level security enabled', async () => {
      await page.testSubj.locator('restrictFieldsQuery0').click();
      await page.testSubj.locator('fieldInput0').waitFor({ state: 'visible' });
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
    });
  });

  test('kibana space privilege flyout has no accessibility violations', async ({
    browserAuth,
    page,
    pageObjects,
  }) => {
    // Space privileges can only be granted by users with global Kibana privileges
    await browserAuth.loginAsAdmin();
    const { securityRoles } = pageObjects;
    await securityRoles.goto();
    await securityRoles.clickCreateNewRole();

    await test.step('space privilege flyout', async () => {
      await page.testSubj.locator('addSpacePrivilegeButton').click();
      await page.testSubj.locator('cancelSpacePrivilegeButton').waitFor({ state: 'visible' });
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
    });

    await test.step('customized feature privileges', async () => {
      await page.components.comboBox('spaceSelectorComboBox').setSelectedOptions(['* All Spaces']);
      await page.testSubj.locator('featureCategory_kibana').click();
      const { violations } = await page.checkA11y();
      expect(violations).toStrictEqual([]);
      await page.testSubj.locator('cancelSpacePrivilegeButton').click();
    });
  });

  test('privilege summary flyout has no accessibility violations', async ({
    browserAuth,
    page,
    pageObjects,
  }) => {
    // Space privileges can only be granted by users with global Kibana privileges
    await browserAuth.loginAsAdmin();
    const { securityRoles } = pageObjects;
    await securityRoles.clickEditRole(kibanaRoleName);
    await page.testSubj.locator('viewPrivilegeSummaryButton').click();
    await page.testSubj
      .locator('privilegeSummaryFeatureCategory_kibana')
      .waitFor({ state: 'visible' });

    const { violations } = await page.checkA11y();
    expect(violations).toStrictEqual([]);
  });
});

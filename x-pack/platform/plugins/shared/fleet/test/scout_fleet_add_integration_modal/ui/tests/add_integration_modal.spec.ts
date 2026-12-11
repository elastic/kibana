/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { test } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';

import { mockPackageList } from '../fixtures/mock_packages';

const HOST_APP = 'fleetAddIntegrationModalHost';

// The server loads a test host plugin, which only a locally started server can do.
test.describe('Fleet Add integration modal', { tag: ['@local-stateful-classic'] }, () => {
  test.beforeEach(async ({ browserAuth, page }) => {
    await mockPackageList(page);
    await browserAuth.loginAsAdmin();
    await page.gotoApp(HOST_APP);
  });

  test('lets the host open the catalogue, search it and get the selected integration', async ({
    page,
  }) => {
    const hostUrl = page.url();

    await page.testSubj.click('hostOpenAddIntegration');
    const modal = page.testSubj.locator('fleetAddIntegrationModal');
    await expect(modal).toBeVisible();
    await expect(page.testSubj.locator('fleetCatalogueCard-nginx')).toBeVisible();
    await expect(page.testSubj.locator('fleetCatalogueCard-apache-logs')).toBeVisible();

    await page.testSubj.fill('fleetCatalogueSearch', 'apache');
    await expect(page.testSubj.locator('fleetCatalogueCard-nginx')).toBeHidden();

    await page.testSubj.click('fleetCatalogueCard-apache-logs');

    await expect(modal).toBeHidden();
    await expect(page.testSubj.locator('hostSelection')).toHaveText(
      JSON.stringify({ pkgName: 'apache', pkgVersion: '1.0.0', integration: 'logs' })
    );
    expect(page.url()).toBe(hostUrl);
  });

  test('reports a close to the host without changing its URL', async ({ page }) => {
    const hostUrl = page.url();

    await page.testSubj.click('hostOpenAddIntegration');
    await expect(page.testSubj.locator('fleetAddIntegrationModal')).toBeVisible();
    await page.keyboard.press('Escape');

    await expect(page.testSubj.locator('fleetAddIntegrationModal')).toBeHidden();
    await expect(page.testSubj.locator('hostCloseCount')).toHaveText('1');
    await expect(page.testSubj.locator('hostSelection')).toHaveText('null');
    expect(page.url()).toBe(hostUrl);
  });
});

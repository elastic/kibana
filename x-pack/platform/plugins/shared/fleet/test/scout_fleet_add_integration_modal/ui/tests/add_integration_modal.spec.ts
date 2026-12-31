/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { test } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';

import { mockCategoryList, mockPackageList } from '../fixtures/mock_packages';

const HOST_APP = 'fleetAddIntegrationModalHost';

// The server loads a test host plugin, which only a locally started server can do.
test.describe('Fleet Add integration modal', { tag: ['@local-stateful-classic'] }, () => {
  test.beforeEach(async ({ browserAuth, page }) => {
    await mockPackageList(page);
    await mockCategoryList(page);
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
    await expect(page.testSubj.locator('integration-card:epr:nginx')).toBeVisible();
    await expect(page.testSubj.locator('integration-card:epr:apache-logs')).toBeVisible();

    await page.testSubj.fill('fleetCatalogueSearch', 'apache');
    await expect(page.testSubj.locator('integration-card:epr:nginx')).toBeHidden();

    await page.testSubj.click('integration-card:epr:apache-logs');

    await expect(modal).toBeHidden();
    await expect(page.testSubj.locator('hostSelection')).toHaveText(
      JSON.stringify({ pkgName: 'apache', pkgVersion: '1.0.0', integration: 'logs' })
    );
    expect(page.url()).toBe(hostUrl);
  });

  test('filters by category without changing the host URL', async ({ page }) => {
    const hostUrl = page.url();

    await page.testSubj.click('hostOpenAddIntegration');
    await expect(page.testSubj.locator('integration-card:epr:nginx')).toBeVisible();

    await page.testSubj.click('epmList.categories.datastore');
    await expect(page.testSubj.locator('integration-card:epr:mysql')).toBeVisible();
    await expect(page.testSubj.locator('integration-card:epr:nginx')).toBeHidden();

    await page.testSubj.click('epmList.categories.');
    await expect(page.testSubj.locator('integration-card:epr:nginx')).toBeVisible();
    expect(page.url()).toBe(hostUrl);
  });

  test('lists the variants of a collection and reports the picked one', async ({ page }) => {
    const hostUrl = page.url();

    await page.testSubj.click('hostOpenAddIntegration');
    const modal = page.testSubj.locator('fleetAddIntegrationModal');
    await expect(page.testSubj.locator('integration-card:epr:redis')).toBeHidden();
    await page.testSubj.click('integration-card:collection:redis');

    await expect(page.testSubj.locator('fleetCatalogueCollection')).toBeVisible();
    await expect(page.testSubj.locator('collectionVariantRow-epr:redis')).toBeVisible();
    await page.testSubj.click('fleetCatalogueCollectionBack');
    await expect(page.testSubj.locator('fleetCatalogueCollection')).toBeHidden();

    await page.testSubj.click('integration-card:collection:redis');
    await page.testSubj.click('collectionVariantRow-epr:redis_otel');

    await expect(modal).toBeHidden();
    await expect(page.testSubj.locator('hostSelection')).toHaveText(
      JSON.stringify({ pkgName: 'redis_otel', pkgVersion: '1.0.0' })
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

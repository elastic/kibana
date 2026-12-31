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
    await expect(modal.getByTestId('integration-card:epr:nginx')).toBeVisible();
    await expect(modal.getByTestId('integration-card:epr:apache-logs')).toBeVisible();

    await modal.getByTestId('fleetCatalogueSearch').fill('apache');
    await expect(modal.getByTestId('integration-card:epr:nginx')).toBeHidden();

    await modal.getByTestId('integration-card:epr:apache-logs').click();

    await expect(modal).toBeHidden();
    await expect(page.testSubj.locator('hostSelection')).toHaveText(
      JSON.stringify({ pkgName: 'apache', pkgVersion: '1.0.0', integration: 'logs' })
    );
    expect(page.url()).toBe(hostUrl);
  });

  test('filters by category without changing the host URL', async ({ page }) => {
    const hostUrl = page.url();

    await page.testSubj.click('hostOpenAddIntegration');
    const modal = page.testSubj.locator('fleetAddIntegrationModal');
    await expect(modal.getByTestId('integration-card:epr:nginx')).toBeVisible();

    await modal.getByTestId('epmList.categories.datastore').click();
    await expect(modal.getByTestId('integration-card:epr:mysql')).toBeVisible();
    await expect(modal.getByTestId('integration-card:epr:nginx')).toBeHidden();

    await modal.getByTestId('epmList.categories.').click();
    await expect(modal.getByTestId('integration-card:epr:nginx')).toBeVisible();
    expect(page.url()).toBe(hostUrl);
  });

  test('sorts the integrations', async ({ page }) => {
    await page.testSubj.click('hostOpenAddIntegration');
    const modal = page.testSubj.locator('fleetAddIntegrationModal');
    const cardIds = () =>
      modal
        .locator('[data-test-subj^="integration-card:"]')
        .evaluateAll((cards) => cards.map((card) => card.getAttribute('data-test-subj')));
    const aToZ = [
      'integration-card:epr:apache',
      'integration-card:epr:apache-logs',
      'integration-card:epr:apache-metrics',
      'integration-card:epr:mysql',
      'integration-card:epr:nginx',
      'integration-card:collection:redis',
    ];
    await expect(modal.getByTestId('integration-card:collection:redis')).toBeVisible();
    expect(await cardIds()).toStrictEqual(aToZ);

    await modal.getByTestId('browseIntegrations.searchBar.sortBtn').click();
    await page.testSubj.click('browseIntegrations.searchBar.sortByZAOption');

    await expect(modal.getByTestId('browseIntegrations.searchBar.sortBtn')).toHaveText('Sort: Z-A');
    expect(await cardIds()).toStrictEqual([...aToZ].reverse());
  });

  test('lists the variants of a collection and reports the picked one', async ({ page }) => {
    const hostUrl = page.url();

    await page.testSubj.click('hostOpenAddIntegration');
    const modal = page.testSubj.locator('fleetAddIntegrationModal');
    await expect(modal.getByTestId('integration-card:epr:redis')).toBeHidden();
    await modal.getByTestId('integration-card:collection:redis').click();

    await expect(modal.getByTestId('fleetCatalogueCollection')).toBeVisible();
    await expect(modal.getByTestId('collectionVariantRow-epr:redis')).toBeVisible();
    await modal.getByTestId('fleetCatalogueCollectionBack').click();
    await expect(modal.getByTestId('fleetCatalogueCollection')).toBeHidden();

    await modal.getByTestId('integration-card:collection:redis').click();
    await modal.getByTestId('collectionVariantRow-epr:redis_otel').click();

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

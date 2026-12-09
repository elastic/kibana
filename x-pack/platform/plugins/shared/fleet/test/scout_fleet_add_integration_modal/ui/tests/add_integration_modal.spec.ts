/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage } from '@kbn/scout';
import { test } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';

const HOST_APP = 'fleetAddIntegrationModalHost';

const mockPackage = (name: string, title: string, policyTemplates: object[] = []) => ({
  id: name,
  name,
  title,
  version: '1.0.0',
  description: `Collect data from ${title}`,
  type: 'integration',
  release: 'ga',
  download: `/epr/${name}/${name}-1.0.0.zip`,
  path: `/package/${name}/1.0.0`,
  categories: ['web'],
  icons: [],
  policy_templates: policyTemplates,
});

const PACKAGES = [
  mockPackage('nginx', 'Nginx'),
  // Two policy templates, so the catalogue shows a card for each integration as well.
  mockPackage('apache', 'Apache', [
    { name: 'logs', title: 'Apache logs', description: 'Collect Apache logs' },
    { name: 'metrics', title: 'Apache metrics', description: 'Collect Apache metrics' },
  ]),
];

// The catalogue is driven by the package list: serve a fixed one so the suite doesn't depend on
// the package registry.
const mockPackageList = (page: ScoutPage) =>
  page.route(
    (url) => url.pathname.endsWith('/api/fleet/epm/packages'),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: PACKAGES }),
      })
  );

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

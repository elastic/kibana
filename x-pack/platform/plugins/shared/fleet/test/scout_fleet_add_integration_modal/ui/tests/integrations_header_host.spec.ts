/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { test } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';

import { mockCategoryList, mockPackageInfo, mockPackageList } from '../fixtures/mock_packages';

// Runs in this suite's config set, which turns on the modal's feature flag.
test.describe(
  'Fleet Add integration modal in the Integrations page header',
  { tag: ['@local-stateful-classic'] },
  () => {
    test.beforeEach(async ({ browserAuth, page }) => {
      await mockPackageList(page);
      await mockCategoryList(page);
      await mockPackageInfo(page);
      await browserAuth.loginAsAdmin();
      // The Installed integrations page needs more of each package than the mocked list has.
      await page.gotoApp('integrations/browse');
    });

    test('closes without changing the page URL', async ({ page }) => {
      const pageUrl = page.url();

      await page.testSubj.click('integrationsHeaderAddIntegrationButton');
      const modal = page.testSubj.locator('fleetAddIntegrationModal');
      await expect(modal).toBeVisible();
      await expect(modal.getByTestId('integration-card:epr:nginx')).toBeVisible();
      await page.keyboard.press('Escape');

      await expect(modal).toBeHidden();
      expect(page.url()).toBe(pageUrl);
    });

    test('opens the add integration page for the selected integration', async ({ page }) => {
      await page.testSubj.click('integrationsHeaderAddIntegrationButton');
      const modal = page.testSubj.locator('fleetAddIntegrationModal');
      await expect(modal).toBeVisible();
      await modal.getByTestId('integration-card:epr:apache-logs').click();

      await expect(modal).toBeHidden();
      await expect(page).toHaveURL(
        /\/app\/integrations\/detail\/apache-1\.0\.0\/add-integration\/logs/
      );
    });

    test('opens the overview page of a package without an add integration flow', async ({
      page,
    }) => {
      await page.testSubj.click('integrationsHeaderAddIntegrationButton');
      const modal = page.testSubj.locator('fleetAddIntegrationModal');
      await expect(modal).toBeVisible();
      await modal.getByTestId('integration-card:epr:nginx').click();

      await expect(modal).toBeHidden();
      await expect(page).toHaveURL(/\/app\/integrations\/detail\/nginx-1\.0\.0\/overview/);
      await expect(page.testSubj.locator('epm.OverviewPage')).toBeVisible();
    });
  }
);

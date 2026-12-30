/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { test } from '@kbn/scout';
import type { KibanaRole } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';

import { mockPackageList } from '../fixtures/mock_packages';

const HOST_APP = 'fleetAddIntegrationModalHost';

// Read privilege for integrations: the user can browse integrations but not install them.
const integrationsReadRole: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [{ base: [], feature: { fleetv2: ['all'], fleet: ['read'] }, spaces: ['*'] }],
};

// The server loads a test host plugin, which only a locally started server can do.
test.describe(
  'Fleet Add integration modal without the privilege to install',
  { tag: ['@local-stateful-classic'] },
  () => {
    test.beforeEach(async ({ browserAuth, page }) => {
      await mockPackageList(page);
      await browserAuth.loginWithCustomRole(integrationsReadRole);
      await page.gotoApp(HOST_APP);
    });

    test('lets the user browse, explains why they cannot add, and reports no selection', async ({
      page,
    }) => {
      await page.testSubj.click('hostOpenAddIntegration');
      await expect(page.testSubj.locator('fleetCatalogueCard-nginx')).toBeVisible();
      await expect(page.testSubj.locator('fleetCatalogueReadOnlyCallout')).toBeVisible();

      await page.testSubj.fill('fleetCatalogueSearch', 'apache');
      await expect(page.testSubj.locator('fleetCatalogueCard-nginx')).toBeHidden();

      await page.testSubj.click('fleetCatalogueCard-apache-logs', { force: true });

      await expect(page.testSubj.locator('fleetAddIntegrationModal')).toBeVisible();
      await expect(page.testSubj.locator('hostSelection')).toHaveText('null');
    });
  }
);

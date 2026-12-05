/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/ui';
import { test } from '../../../common/ui/fixtures';

test.describe('PrivateLocationsSettings', { tag: tags.stateful.classic }, () => {
  const LOCATION_LABEL = 'Test private';
  const FLEET_POLICY_NAME = 'Test fleet policy';

  test.beforeAll(async ({ syntheticsServices }) => {
    await syntheticsServices.deletePrivateLocations();
    await syntheticsServices.deleteMonitors();
    await syntheticsServices.deleteSyntheticsIntegrations();
    await syntheticsServices.createFleetAgentPolicy(FLEET_POLICY_NAME);
  });

  test.afterAll(async ({ syntheticsServices }) => {
    await syntheticsServices.deleteSyntheticsIntegrations();
    await syntheticsServices.deletePrivateLocations();
  });

  test('creates a private location', async ({
    pageObjects,
    page,
    browserAuth,
    syntheticsServices,
  }) => {
    await browserAuth.loginAsAdmin();
    await pageObjects.syntheticsApp.navigateToSettings();
    await pageObjects.syntheticsApp.navigateToSettingsTab('Private Locations');

    await test.step('spaces options are available only after selecting an agent policy', async () => {
      await page.click('button:has-text("Create location")');
      await expect(
        page.locator('[data-test-subj="euiComboBoxPill"]:has-text("Default")')
      ).toBeHidden();
      await page.testSubj.click('syntheticsAgentPolicySelect');
      await page.click(`button[role="option"]:has-text("${FLEET_POLICY_NAME}Agents: 0")`);
      await expect(
        page.locator('[data-test-subj="euiComboBoxPill"]:has-text("Default")')
      ).toBeVisible();
      await page.click('button:has-text("Cancel")');
    });

    await test.step('create private location', async () => {
      await pageObjects.syntheticsApp.createPrivateLocation({
        name: LOCATION_LABEL,
        agentPolicy: FLEET_POLICY_NAME,
        tags: ['Basement', 'Area51'],
      });
      await expect(page.locator(`td:has-text("${LOCATION_LABEL}")`)).toBeVisible();
      expect(await syntheticsServices.getPrivateLocations()).toHaveLength(1);
    });
  });
});

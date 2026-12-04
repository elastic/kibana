/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/ui';
import { test } from '../../../common/ui/fixtures';

test.describe('PrivateLocationsSettings - assigned monitor', { tag: tags.stateful.classic }, () => {
  const LOCATION_LABEL = 'Test private';
  const NEW_LOCATION_LABEL = 'Updated Test Location';
  const FLEET_POLICY_NAME = 'Test fleet policy';
  const MONITOR_NAME = 'test-monitor';

  test.beforeAll(async ({ syntheticsServices }) => {
    await syntheticsServices.deletePrivateLocations();
    await syntheticsServices.deleteMonitors();
    await syntheticsServices.deleteSyntheticsIntegrations();
    const agentPolicyId = await syntheticsServices.createFleetAgentPolicy(FLEET_POLICY_NAME);
    await syntheticsServices.createPrivateLocation({
      label: LOCATION_LABEL,
      agentPolicyId,
      tags: ['Basement', 'Area51'],
    });
    const [location] = await syntheticsServices.getPrivateLocations();
    await syntheticsServices.addMonitorSimple(MONITOR_NAME, {
      locations: [location],
      type: 'browser',
    });
  });

  test.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginAsAdmin();
  });

  test.afterAll(async ({ syntheticsServices }) => {
    await syntheticsServices.deleteMonitors();
    await syntheticsServices.deleteSyntheticsIntegrations();
    await syntheticsServices.deletePrivateLocations();
  });

  test('edits the location label and propagates it to the Fleet integration policy', async ({
    pageObjects,
    page,
  }) => {
    await pageObjects.syntheticsApp.navigateToPrivateLocations();
    await page.testSubj.click('action-edit');
    await expect(page.testSubj.locator('syntheticsAgentPolicySelect')).toBeEnabled();
    await expect(page.locator('[aria-label="Tags"]')).toBeEnabled();
    await expect(page.locator('[aria-label="Spaces "]')).toBeDisabled();
    await page.testSubj.fill('syntheticsLocationFormFieldText', NEW_LOCATION_LABEL);
    await page.testSubj.click('syntheticsLocationFlyoutSaveButton');
    await expect(page.locator(`td:has-text("${NEW_LOCATION_LABEL}")`)).toBeVisible();

    await pageObjects.syntheticsApp.navigateToFleetIntegrationPolicies();
    await expect(page.locator(`text="${MONITOR_NAME}-${NEW_LOCATION_LABEL}"`)).toBeVisible();
  });

  test('Fleet integration policy is managed by Synthetics and links to its edit page', async ({
    pageObjects,
    page,
    syntheticsServices,
  }) => {
    const [{ label }] = await syntheticsServices.getPrivateLocations();
    await pageObjects.syntheticsApp.navigateToFleetIntegrationPolicies();
    await page.click(`text="${MONITOR_NAME}-${label}"`);
    // there is "ghost" element with the same locator, so we need to specify the first one
    // eslint-disable-next-line playwright/no-nth-methods
    await expect(page.testSubj.locator('syntheticsManagedPolicyCallout').first()).toBeVisible();

    await page.click('text="Edit in Synthetics"');
    await expect(page.getByRole('heading', { name: 'Edit Monitor' })).toBeVisible();
    await expect(page.testSubj.locator('syntheticsMonitorConfigName')).toHaveValue(MONITOR_NAME);
  });

  test('location cannot be deleted while a monitor is assigned', async ({
    pageObjects,
    page,
    syntheticsServices,
  }) => {
    const [{ label }] = await syntheticsServices.getPrivateLocations();
    await pageObjects.syntheticsApp.navigateToPrivateLocations();
    await expect(page.locator(`td:has-text("${label}")`)).toBeVisible();
    await expect(page.testSubj.locator('action-delete')).toBeDisabled();
  });
});

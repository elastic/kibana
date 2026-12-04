/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/ui';
import { test } from '../../../common/ui/fixtures';

test.describe('PrivateLocationsSettings - delete', { tag: tags.stateful.classic }, () => {
  const LOCATION_LABEL = 'Test private';
  const FLEET_POLICY_NAME = 'Test fleet policy';

  test.beforeAll(async ({ syntheticsServices }) => {
    await syntheticsServices.deletePrivateLocations();
    await syntheticsServices.deleteMonitors();
    await syntheticsServices.deleteSyntheticsIntegrations();
    const agentPolicyId = await syntheticsServices.createFleetAgentPolicy(FLEET_POLICY_NAME);
    await syntheticsServices.createPrivateLocation({ label: LOCATION_LABEL, agentPolicyId });
  });

  test.afterAll(async ({ syntheticsServices }) => {
    await syntheticsServices.deletePrivateLocations();
  });

  test('deletes a location without assigned monitors', async ({
    pageObjects,
    page,
    browserAuth,
  }) => {
    await browserAuth.loginAsAdmin();
    await pageObjects.syntheticsApp.navigateToPrivateLocations();
    await expect(page.locator(`td:has-text("${LOCATION_LABEL}")`)).toBeVisible();
    await pageObjects.syntheticsApp.deleteLocation();
    await expect(page.getByText('Create your first private location')).toBeVisible();
  });
});

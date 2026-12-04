/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/ui';
import { test } from '../../../common/ui/fixtures';

test.describe('PrivateLocationsSettings - viewer', { tag: tags.stateful.classic }, () => {
  test('viewer cannot create locations', async ({ pageObjects, page, browserAuth }) => {
    await browserAuth.loginAsViewer();
    await pageObjects.syntheticsApp.navigateToSettings();
    await pageObjects.syntheticsApp.navigateToSettingsTab('Private Locations');
    const createBtn = page.testSubj.locator('addPrivateLocationButton');
    await expect(createBtn).toBeDisabled();
    await createBtn.hover({ force: true });
    await expect(
      page.getByText('You do not have sufficient permissions to perform this action.')
    ).toBeVisible();
  });
});

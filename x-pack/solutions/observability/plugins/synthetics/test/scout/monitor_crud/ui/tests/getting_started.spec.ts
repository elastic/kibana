/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/ui';
import { test } from '../../../common/ui/fixtures';

// Failing: See https://github.com/elastic/kibana/issues/302135
// The getting-started flow requires an empty monitor list and clears shared resources.
test.describe.skip(
  'GettingStarted',
  { tag: [...tags.local.stateful.classic, ...tags.local.serverless.observability.complete] },
  () => {
    let locationLabel: string;

    test.beforeAll(async ({ syntheticsServices }) => {
      await syntheticsServices.enable();
      await syntheticsServices.deleteMonitors();
      const location = await syntheticsServices.ensurePrivateLocationExists();
      locationLabel = location.label;
    });

    test.afterAll(async ({ syntheticsServices }) => {
      await syntheticsServices.deleteMonitors();
      await syntheticsServices.deletePrivateLocations();
    });

    test('creates a basic monitor from getting started page', async ({
      pageObjects,
      page,
      browserAuth,
    }) => {
      await test.step('navigate to monitor management and login', async () => {
        await browserAuth.loginAsPrivilegedUser();
        await pageObjects.syntheticsApp.navigateToGettingStarted();
      });

      await test.step('shows validation error on submit', async () => {
        await page.testSubj.click('syntheticsMonitorConfigSubmitButton');
        await expect(page.getByText('URL is required')).toBeVisible();
      });

      await test.step('create basic monitor', async () => {
        await pageObjects.syntheticsApp.fillFirstMonitorDetails({
          url: 'https://www.elastic.co',
          location: locationLabel,
        });
        await pageObjects.syntheticsApp.confirmAndSave();
      });
    });
  }
);

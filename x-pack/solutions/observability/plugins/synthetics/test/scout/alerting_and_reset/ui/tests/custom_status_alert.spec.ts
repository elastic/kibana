/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/ui';
import { test } from '../../../common/ui/fixtures';

test.describe(
  'CustomStatusAlert',
  {
    tag: [...tags.stateful.classic, ...tags.local.serverless.observability.complete],
  },
  () => {
    let configId: string;

    test.beforeAll(async ({ syntheticsServices }) => {
      // Without enablement the app shows the "Synthetics App is currently disabled"
      // banner and the overview never renders its date picker. Don't rely on a
      // sibling suite having enabled it first (retries re-run this suite alone).
      await syntheticsServices.enable();
      await syntheticsServices.cleanUp();
    });

    test.afterAll(async ({ syntheticsServices }) => {
      await syntheticsServices.cleanUp();
    });

    test('creates a custom status alert rule', async ({
      pageObjects,
      page,
      browserAuth,
      syntheticsServices,
    }) => {
      const firstCheckTime = new Date(Date.now()).toISOString();

      await test.step('login and navigate to overview', async () => {
        await browserAuth.loginAsPrivilegedUser();
        await pageObjects.syntheticsApp.navigateToOverview(15);
      });

      await test.step('create monitor and summary doc', async () => {
        configId = await syntheticsServices.addMonitor(
          'Test Monitor',
          {
            type: 'http',
            urls: 'https://www.google.com',
          },
          configId
        );
        await syntheticsServices.addSummaryDocument({
          timestamp: firstCheckTime,
          configId,
        });
      });

      await test.step('create custom status rule', async () => {
        await pageObjects.syntheticsApp.refreshOverview();
        await pageObjects.syntheticsApp.openManageStatusRule();
        await page.testSubj.click('createNewStatusRule');

        const ruleCreationResponse = page.waitForResponse(
          (response) =>
            response.url().includes('api/alerting/rule') && response.request().method() === 'POST'
        );

        await page.testSubj.click('ruleFormStep-details');
        await expect(page.getByText('Related dashboards')).toBeVisible();
        await page.testSubj.click('ruleFlyoutFooterSaveButton');
        await page.testSubj.click('confirmModalConfirmButton');

        const response = await ruleCreationResponse;
        expect(response.ok()).toBe(true);
      });

      await test.step('verify rule creation', async () => {
        const ruleName = 'Synthetics monitor status rule';
        await pageObjects.syntheticsApp.goToRulesPage();
        // Search by name to force a fresh scoped query: the list fetches once on load, which with preset rules (serverless) can predate the new rule being queryable.
        await page.testSubj.fill('ruleSearchField', ruleName);
        await page.testSubj.locator('ruleSearchField').press('Enter');
        await expect(page.getByText(ruleName)).toBeVisible();
      });
    });
  }
);

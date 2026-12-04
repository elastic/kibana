/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Scout UI test for the flyout_v2 rule flyout.
 *
 * Entry path: Alerts page → alerts table "Rule" column → click the rule name → the v2 rule
 * flyout opens.
 */

import { spaceTest, tags, CUSTOM_QUERY_RULE } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { AUDITBEAT_ARCHIVE_INDEX } from '../../../fixtures';
import { getFlyoutV2Kinds } from '../../../fixtures/alerts';

const FLYOUT_OPEN_TIMEOUT_MS = 15_000;
// A URL-restored flyout opens once the whole page has loaded.
const FLYOUT_RESTORE_TIMEOUT_MS = 30_000;

spaceTest.describe(
  'Rule flyout v2',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    let ruleName: string;

    spaceTest.beforeEach(async ({ browserAuth, apiServices, scoutSpace }) => {
      ruleName = `${CUSTOM_QUERY_RULE.name}_${scoutSpace.id}_${Date.now()}`;
      await apiServices.detectionRule.createCustomQueryRule({
        ...CUSTOM_QUERY_RULE,
        name: ruleName,
        index: [AUDITBEAT_ARCHIVE_INDEX],
      });
      await browserAuth.loginAsPlatformEngineer();
    });

    spaceTest.afterEach(async ({ apiServices }) => {
      await apiServices.detectionRule.deleteAll();
      await apiServices.detectionAlerts.deleteAll();
    });

    spaceTest('rule name in the alerts table opens the rule flyout v2', async ({ pageObjects }) => {
      await pageObjects.alertsTablePage.navigate();
      await pageObjects.alertsTablePage.waitForRuleAlert(ruleName);

      // Click the rule name link in the "Rule" column.
      await pageObjects.alertsTablePage.clickRuleName(ruleName);

      // The v2 rule flyout opens, titled with the rule name.
      await expect(pageObjects.ruleFlyout.title).toBeVisible({
        timeout: FLYOUT_OPEN_TIMEOUT_MS,
      });
      await expect(pageObjects.ruleFlyout.title).toContainText(ruleName);
    });

    spaceTest(
      'the rule flyout is written to the URL, restored on reload and cleared on close',
      async ({ page, pageObjects }) => {
        const { alertsTablePage, ruleFlyout } = pageObjects;
        await alertsTablePage.navigate();
        await alertsTablePage.waitForRuleAlert(ruleName);
        await alertsTablePage.clickRuleName(ruleName);
        await expect(ruleFlyout.title).toContainText(ruleName, { timeout: FLYOUT_OPEN_TIMEOUT_MS });
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual(['rule']);

        await page.reload();
        await expect(ruleFlyout.title).toContainText(ruleName, {
          timeout: FLYOUT_RESTORE_TIMEOUT_MS,
        });
        expect(getFlyoutV2Kinds(page.url())).toStrictEqual(['rule']);

        await page.keyboard.press('Escape');
        await expect(ruleFlyout.title).toBeHidden();
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual([]);
      }
    );
  }
);

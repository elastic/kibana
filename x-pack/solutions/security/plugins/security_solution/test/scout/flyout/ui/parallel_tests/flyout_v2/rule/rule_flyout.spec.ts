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
import { LEGACY_FLYOUT_URL_PARAM, getFlyoutV2Kinds } from '../../../fixtures/alerts';

const FLYOUT_OPEN_TIMEOUT_MS = 15_000;
// A URL-restored flyout opens once the whole page has loaded.
const FLYOUT_RESTORE_TIMEOUT_MS = 30_000;

spaceTest.describe(
  'Rule flyout v2',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    let ruleName: string;
    let ruleId: string;

    spaceTest.beforeEach(async ({ browserAuth, apiServices, scoutSpace }) => {
      ruleName = `${CUSTOM_QUERY_RULE.name}_${scoutSpace.id}_${Date.now()}`;
      ({ id: ruleId } = await apiServices.detectionRule.createCustomQueryRule({
        ...CUSTOM_QUERY_RULE,
        name: ruleName,
        index: [AUDITBEAT_ARCHIVE_INDEX],
      }));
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

    spaceTest('the title links to the rule details page in a new tab', async ({ pageObjects }) => {
      const { alertsTablePage, ruleFlyout } = pageObjects;
      await alertsTablePage.navigate();
      await alertsTablePage.waitForRuleAlert(ruleName);
      await alertsTablePage.clickRuleName(ruleName);
      await expect(ruleFlyout.title).toContainText(ruleName, { timeout: FLYOUT_OPEN_TIMEOUT_MS });

      await expect(ruleFlyout.titleLink).toHaveAttribute('target', '_blank');
      await expect(ruleFlyout.titleLink).toHaveAttribute(
        'href',
        new RegExp(`/app/security/rules/id/${ruleId}`)
      );
    });

    spaceTest(
      'a legacy rule-panel flyout link opens the rule flyout',
      async ({ page, pageObjects }) => {
        await page.gotoApp('security/alerts', {
          params: {
            [LEGACY_FLYOUT_URL_PARAM]: `(right:(id:rule-panel,params:(ruleId:'${ruleId}')))`,
          },
        });
        await expect(pageObjects.ruleFlyout.title).toContainText(ruleName, {
          timeout: FLYOUT_RESTORE_TIMEOUT_MS,
        });
        await expect
          .poll(() => new URL(page.url()).searchParams.has(LEGACY_FLYOUT_URL_PARAM))
          .toBe(false);
        // FIXME: assert `flyoutV2` is ['rule'] once #309316 lands (right-only legacy links).
      }
    );

    spaceTest(
      'the rule name in the document flyout Table tab opens the rule flyout as a new root, and Back returns to the document',
      async ({ page, pageObjects }) => {
        const { documentFlyout, ruleFlyout } = pageObjects;
        await documentFlyout.openForRule(ruleName);
        await documentFlyout.tableTab.click();
        await expect(documentFlyout.documentTable).toBeVisible();
        // The search filters on key events, which `fill` doesn't send.
        await documentFlyout.documentTableSearchInput.pressSequentially('kibana.alert.rule.name');
        await documentFlyout.documentTableSearchInput.press('Enter');

        await documentFlyout.documentTableFieldLink('kibana.alert.rule.name').click();
        await expect(ruleFlyout.title).toContainText(ruleName, { timeout: FLYOUT_OPEN_TIMEOUT_MS });
        // The link opens a new root in the document flyout's history group, not a child.
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual(['rule']);

        await ruleFlyout.backButton.click();
        await expect(ruleFlyout.title).toBeHidden();
        await expect(documentFlyout.title).toContainText(ruleName);
      }
    );
  }
);

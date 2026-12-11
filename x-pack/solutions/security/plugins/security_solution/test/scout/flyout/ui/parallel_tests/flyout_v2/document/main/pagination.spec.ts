/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest, tags, CUSTOM_QUERY_RULE } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { getFlyoutV2Kinds } from '../../../../fixtures/alerts';

/**
 * The document flyout opened from the alerts table follows the table: expanding another row shows
 * that alert in the same flyout (no second flyout, no Back), and the header pager moves through the
 * table's alerts.
 */
spaceTest.describe(
  'Document flyout v2 — pagination',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    let firstRuleName: string;
    let secondRuleName: string;

    spaceTest.beforeEach(async ({ browserAuth, apiServices, scoutSpace }, testInfo) => {
      // Two rule executions can be slow under parallel load.
      testInfo.setTimeout(testInfo.timeout + 120_000);

      // Two rules over the same single source event raise two alerts with different titles.
      const { sourceIndex } = await apiServices.host.createHostFixture(scoutSpace.id);
      const suffix = `${scoutSpace.id}_${Date.now()}`;
      firstRuleName = `${CUSTOM_QUERY_RULE.name}_first_${suffix}`;
      secondRuleName = `${CUSTOM_QUERY_RULE.name}_second_${suffix}`;
      for (const [ruleId, name] of [
        [`first-${suffix}`, firstRuleName],
        [`second-${suffix}`, secondRuleName],
      ]) {
        await apiServices.detectionRule.createCustomQueryRule({
          ...CUSTOM_QUERY_RULE,
          rule_id: ruleId,
          name,
          index: [sourceIndex],
        });
      }
      await apiServices.detectionAlerts.waitForAlerts(firstRuleName, 1, 120_000);
      await apiServices.detectionAlerts.waitForAlerts(secondRuleName, 1, 120_000);

      await browserAuth.loginAsPlatformEngineer();
    });

    spaceTest.afterEach(async ({ apiServices, scoutSpace }) => {
      try {
        await apiServices.detectionRule.deleteAll();
        await apiServices.detectionAlerts.deleteAll();
      } finally {
        await apiServices.host.cleanupHostFixture(scoutSpace.id);
      }
    });

    spaceTest(
      'expanding another row shows that alert in the same flyout, and the pager moves between them',
      async ({ page, pageObjects }) => {
        const { alertsTablePage, documentFlyout } = pageObjects;

        await documentFlyout.openForRule(firstRuleName);
        await expect(documentFlyout.title).toContainText(firstRuleName);
        await expect(documentFlyout.pagination).toBeVisible();

        await alertsTablePage.expandFirstAlertDetailsFlyout(secondRuleName);
        await expect(documentFlyout.title).toContainText(secondRuleName);
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual(['document']);

        // The table's sort decides which alert is first, so check the pager reaches both. The
        // first-page button is disabled when the flyout already shows the first alert.
        if (await documentFlyout.paginationButton('first').isEnabled()) {
          await documentFlyout.paginationButton('first').click();
        }
        const firstPageTitle = await documentFlyout.title.innerText();
        await documentFlyout.paginationButton('last').click();
        await expect(documentFlyout.title).not.toHaveText(firstPageTitle);
        const lastPageTitle = await documentFlyout.title.innerText();

        expect([firstPageTitle, lastPageTitle].map((title) => title.trim()).sort()).toStrictEqual(
          [firstRuleName, secondRuleName].sort()
        );
      }
    );
  }
);

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest, tags, CUSTOM_QUERY_RULE, PREVALENCE_HOST_NAME } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { getFlyoutV2Kinds } from '../../../../fixtures/alerts';
import { captureCopiedText } from '../../../../fixtures/clipboard';

// The tools flyout can be slow to mount under parallel load.
const TOOL_FLYOUT_TIMEOUT_MS = 20_000;

/**
 * The document flyout Table and JSON tabs, in the main flyout and in a child document flyout, and
 * closing a whole flyout stack at once.
 */
spaceTest.describe(
  'Document flyout v2 — tabs and flyout stack',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    let ruleName: string;

    spaceTest.beforeEach(async ({ apiServices, browserAuth, scoutSpace }) => {
      const { sourceIndex } = await apiServices.prevalence.createPrevalenceFixture(scoutSpace.id);
      ruleName = `${CUSTOM_QUERY_RULE.name}_${scoutSpace.id}_${Date.now()}`;
      await apiServices.detectionRule.createCustomQueryRule({
        ...CUSTOM_QUERY_RULE,
        name: ruleName,
        index: [sourceIndex],
      });
      await browserAuth.loginAsPlatformEngineer();
    });

    spaceTest.afterEach(async ({ apiServices, scoutSpace }) => {
      try {
        await apiServices.detectionRule.deleteAll();
        await apiServices.detectionAlerts.deleteAll();
      } finally {
        await apiServices.prevalence.cleanupPrevalenceFixture(scoutSpace.id);
      }
    });

    spaceTest('Table tab: search filters the rows', async ({ page, pageObjects }) => {
      const { documentFlyout } = pageObjects;
      await documentFlyout.openForRule(ruleName);

      await documentFlyout.tableTab.click();
      await expect(documentFlyout.documentTable).toBeVisible();
      // The search filters on key events, which `fill` doesn't send.
      await documentFlyout.documentTableSearchInput.pressSequentially('host.name');
      await documentFlyout.documentTableSearchInput.press('Enter');

      const hostNameRow = page.testSubj.locator('flyout-table-row-host.name');
      await expect(hostNameRow).toBeVisible();
      // `@timestamp` is the unfiltered table's first row, so hiding it shows the search applied.
      await expect(page.testSubj.locator('flyout-table-row-@timestamp')).toBeHidden();
      await expect(page.testSubj.locator('flyout-table-row-user.name')).toBeHidden();
      await expect(hostNameRow).toContainText(PREVALENCE_HOST_NAME);
    });

    spaceTest(
      'a child document flyout can switch to its Table and JSON tabs',
      async ({ pageObjects }) => {
        const { documentFlyout, prevalenceTool } = pageObjects;
        await documentFlyout.openForRule(ruleName);
        await documentFlyout.expandInsightsSection();
        await prevalenceTool.titleLink.click();
        await expect(prevalenceTool.toolsFlyoutTitle).toBeVisible({
          timeout: TOOL_FLYOUT_TIMEOUT_MS,
        });
        await prevalenceTool.toolsFlyoutTitle.click();
        await documentFlyout.waitForChildDocumentFlyout();

        const child = documentFlyout.childDocumentFlyoutRoot;
        await child.getByTestId('securitySolutionDocumentDetailsFlyoutTableTab').click();
        await expect(child.getByTestId('securitySolutionFlyoutDocumentTable')).toBeVisible();

        await child.getByTestId('securitySolutionDocumentDetailsFlyoutJsonTab').click();
        await expect(child.getByTestId('securitySolutionFlyoutjsonView')).toContainText('"_id"');
      }
    );

    spaceTest(
      'closing the root flyout closes the whole stack and clears the URL',
      async ({ page, pageObjects }) => {
        const { documentFlyout, prevalenceTool } = pageObjects;
        await documentFlyout.openForRule(ruleName);
        await documentFlyout.expandInsightsSection();
        await prevalenceTool.titleLink.click();
        await expect(prevalenceTool.toolsFlyoutTitle).toBeVisible({
          timeout: TOOL_FLYOUT_TIMEOUT_MS,
        });
        await prevalenceTool.toolsFlyoutTitle.click();
        await documentFlyout.waitForChildDocumentFlyout();
        await expect
          .poll(() => getFlyoutV2Kinds(page.url()))
          .toStrictEqual(['documentPrevalence', 'document']);

        await prevalenceTool.closeButton.click();

        await expect(prevalenceTool.toolsFlyoutTitle).toBeHidden();
        await expect(documentFlyout.childDocumentFlyout).toBeHidden();
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual([]);
      }
    );

    spaceTest('JSON tab: Copy to clipboard copies the raw alert', async ({ page, pageObjects }) => {
      const { documentFlyout } = pageObjects;
      await documentFlyout.openForRule(ruleName);
      await documentFlyout.jsonTab.click();
      await expect(documentFlyout.jsonView).toBeVisible();

      const copied = await captureCopiedText(page, () => documentFlyout.jsonCopyButton.click());

      expect(copied).toContain('"_id"');
      expect(copied).toContain(ruleName);
    });

    spaceTest(
      'the selected tab is remembered when the flyout is reopened',
      async ({ page, pageObjects }) => {
        const { documentFlyout } = pageObjects;
        await documentFlyout.openForRule(ruleName);
        await documentFlyout.jsonTab.click();
        await expect(documentFlyout.jsonView).toBeVisible();

        await page.keyboard.press('Escape');
        await expect(documentFlyout.title).toBeHidden();
        await documentFlyout.openForRule(ruleName);

        await expect(documentFlyout.jsonView).toBeVisible();
      }
    );
  }
);

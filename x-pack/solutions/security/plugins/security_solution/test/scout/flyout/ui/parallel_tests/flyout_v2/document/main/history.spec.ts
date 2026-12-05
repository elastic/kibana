/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest, tags, CUSTOM_QUERY_RULE } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { getFlyoutV2Kinds } from '../../../../fixtures/alerts';

// The tools flyout can be slow to mount under parallel load.
const TOOL_FLYOUT_TIMEOUT_MS = 20_000;
// A reload restores the flyouts once the whole page has loaded and the documents are fetched.
const URL_RESTORE_TIMEOUT_MS = 30_000;

/**
 * Flyouts opened from the document flyout share its history group: a tool opens as a new root
 * session, so EUI offers Back to the flyout it replaced. These tests walk that stack and check the
 * `flyoutV2` URL param follows it.
 */
spaceTest.describe(
  'Document flyout v2 — history',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    let ruleName: string;

    spaceTest.beforeEach(async ({ browserAuth, apiServices, scoutSpace }, testInfo) => {
      // Rule execution can be slow under parallel load.
      testInfo.setTimeout(testInfo.timeout + 120_000);

      // Correlated source documents, so the correlations tool has rows to open child flyouts from.
      const { sourceIndex } = await apiServices.correlations.createCorrelationsFixture(
        scoutSpace.id
      );

      ruleName = `${CUSTOM_QUERY_RULE.name}_${scoutSpace.id}_${Date.now()}`;
      await apiServices.detectionRule.createCustomQueryRule({
        ...CUSTOM_QUERY_RULE,
        name: ruleName,
        index: [sourceIndex],
      });
      await apiServices.detectionAlerts.waitForAlerts(ruleName, 1, 120_000);

      await browserAuth.loginAsPlatformEngineer();
    });

    spaceTest.afterEach(async ({ apiServices, scoutSpace }) => {
      try {
        await apiServices.detectionRule.deleteAll();
        await apiServices.detectionAlerts.deleteAll();
      } finally {
        await apiServices.correlations.cleanupCorrelationsFixture(scoutSpace.id);
      }
    });

    spaceTest(
      'Back on a tool flyout returns to the document flyout it was opened from',
      async ({ page, pageObjects }) => {
        const { documentFlyout, correlationsTool } = pageObjects;

        await documentFlyout.openForRule(ruleName);
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual(['document']);

        await documentFlyout.expandInsightsSection();
        await correlationsTool.titleLink.click();
        await expect(correlationsTool.toolsFlyoutHeader).toBeVisible({
          timeout: TOOL_FLYOUT_TIMEOUT_MS,
        });
        await expect
          .poll(() => getFlyoutV2Kinds(page.url()))
          .toStrictEqual(['documentCorrelations']);

        await correlationsTool.backButton.click();

        await expect(correlationsTool.toolsFlyoutHeader).toBeHidden();
        await expect(documentFlyout.title).toContainText(ruleName);
        // FIXME: Back closes the tool (its onClose clears `flyoutV2`) but nothing writes the
        // document back, so the URL is empty and a reload loses the flyout. Assert
        // `getFlyoutV2Kinds(page.url())` equals ['document'] once that is fixed.
      }
    );

    spaceTest(
      'Escape closes only the top flyout of the stack, and the URL follows',
      async ({ page, pageObjects }) => {
        const { documentFlyout, correlationsTool } = pageObjects;

        await documentFlyout.openForRule(ruleName);
        await documentFlyout.expandInsightsSection();
        await correlationsTool.titleLink.click();
        await expect(correlationsTool.toolsFlyoutHeader).toBeVisible({
          timeout: TOOL_FLYOUT_TIMEOUT_MS,
        });

        await expect(correlationsTool.sameSourceAlertsSectionTable).toBeVisible();
        await correlationsTool.sameSourceAlertsSectionFirstPreviewButton.click();
        await documentFlyout.waitForChildDocumentFlyout();
        await expect(documentFlyout.childDocumentAlertTitle).toContainText(ruleName);
        await expect
          .poll(() => getFlyoutV2Kinds(page.url()))
          .toStrictEqual(['documentCorrelations', 'document']);

        // First Escape: the child document flyout closes, the tool stays.
        await documentFlyout.closeChildDocumentFlyout();
        await expect(correlationsTool.toolsFlyoutHeader).toBeVisible();
        await expect
          .poll(() => getFlyoutV2Kinds(page.url()))
          .toStrictEqual(['documentCorrelations']);

        // Second Escape: the tool closes, and with it the whole history group.
        await page.keyboard.press('Escape');
        await expect(correlationsTool.toolsFlyoutHeader).toBeHidden();
        await expect(documentFlyout.title).toBeHidden();
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual([]);
      }
    );

    spaceTest(
      'a tool with a child document is restored from the URL on reload',
      async ({ page, pageObjects }) => {
        const { documentFlyout, correlationsTool } = pageObjects;

        await documentFlyout.openForRule(ruleName);
        await documentFlyout.expandInsightsSection();
        await correlationsTool.titleLink.click();
        await expect(correlationsTool.toolsFlyoutHeader).toBeVisible({
          timeout: TOOL_FLYOUT_TIMEOUT_MS,
        });
        await expect(correlationsTool.sameSourceAlertsSectionTable).toBeVisible();
        await correlationsTool.sameSourceAlertsSectionFirstPreviewButton.click();
        await documentFlyout.waitForChildDocumentFlyout();
        await expect
          .poll(() => getFlyoutV2Kinds(page.url()))
          .toStrictEqual(['documentCorrelations', 'document']);

        await page.reload();
        await expect(correlationsTool.toolsFlyoutHeader).toBeVisible({
          timeout: URL_RESTORE_TIMEOUT_MS,
        });
        await expect(documentFlyout.childDocumentAlertTitle).toContainText(ruleName, {
          timeout: URL_RESTORE_TIMEOUT_MS,
        });
        expect(getFlyoutV2Kinds(page.url())).toStrictEqual(['documentCorrelations', 'document']);
      }
    );
  }
);

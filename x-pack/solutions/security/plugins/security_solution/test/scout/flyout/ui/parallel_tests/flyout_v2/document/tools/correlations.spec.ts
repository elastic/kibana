/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest, tags, CUSTOM_QUERY_RULE } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { getAlertDocument } from '../../../../fixtures/alerts';

// The correlations overlay can be slow to mount under parallel load.
const TOOL_FLYOUT_TIMEOUT_MS = 20_000;

spaceTest.describe(
  'Document flyout v2 — Correlations tool overlay',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    let ruleName: string;
    let ruleId: string;

    spaceTest.beforeEach(async ({ browserAuth, apiServices, scoutSpace }, testInfo) => {
      // Rule execution can be slow under parallel load.
      testInfo.setTimeout(testInfo.timeout + 120_000);

      const { sourceIndex } = await apiServices.correlations.createCorrelationsFixture(
        scoutSpace.id
      );

      ruleName = `${CUSTOM_QUERY_RULE.name}_${scoutSpace.id}_${Date.now()}`;
      ({ id: ruleId } = await apiServices.detectionRule.createCustomQueryRule({
        ...CUSTOM_QUERY_RULE,
        name: ruleName,
        index: [sourceIndex],
      }));
      await apiServices.detectionAlerts.waitForAlerts(ruleName, 1, 60_000);

      // Verify that a read-only Security Solution analyst can access correlations.
      await browserAuth.loginAsT1Analyst();
    });

    spaceTest.afterEach(async ({ apiServices, scoutSpace }) => {
      await apiServices.cases.cleanup.deleteAllCases(scoutSpace.id);
      await apiServices.detectionRule.deleteAll();
      await apiServices.correlations.cleanupCorrelationsFixture(scoutSpace.id);
      await apiServices.detectionAlerts.deleteAll();
    });

    spaceTest(
      'opens correlations tool overlay and section row expand opens the correct child flyout',
      async ({ pageObjects }) => {
        await pageObjects.documentFlyout.openForRule(ruleName);

        await pageObjects.documentFlyout.expandInsightsSection();

        await pageObjects.correlationsTool.titleLink.waitFor({ state: 'visible' });
        await pageObjects.correlationsTool.titleLink.click();

        // The correlations overlay can be slow to mount under parallel load.
        await expect(pageObjects.correlationsTool.toolsFlyoutHeader).toBeVisible({
          timeout: TOOL_FLYOUT_TIMEOUT_MS,
        });

        await expect(pageObjects.correlationsTool.sameSourceAlertsSectionTable).toBeVisible();
        await pageObjects.correlationsTool.sameSourceAlertsSectionFirstPreviewButton.click();
        await pageObjects.documentFlyout.waitForChildDocumentFlyout();
        await expect(pageObjects.documentFlyout.childDocumentAlertTitle).toContainText(ruleName);

        // Close the child flyout
        await pageObjects.documentFlyout.closeChildDocumentFlyout();

        await expect(pageObjects.correlationsTool.sessionAlertsSectionTable).toBeVisible();
        await pageObjects.correlationsTool.sessionAlertsSectionFirstPreviewButton.click();
        await pageObjects.documentFlyout.waitForChildDocumentFlyout();
        await expect(pageObjects.documentFlyout.childDocumentAlertTitle).toContainText(ruleName);
      }
    );

    spaceTest(
      'the related cases section lists a case the alert is attached to',
      async ({ apiServices, esClient, pageObjects, scoutSpace }) => {
        const caseTitle = `Scout related case ${Date.now()}`;
        const alert = await getAlertDocument(esClient, scoutSpace.id, ruleName);
        const { data: relatedCase } = await apiServices.cases.create(
          {
            title: caseTitle,
            description: 'Created by the Scout document flyout specs.',
            tags: [],
            connector: { id: 'none', name: 'none', type: '.none', fields: null },
            settings: { syncAlerts: false },
            owner: 'securitySolution',
          },
          scoutSpace.id
        );
        await apiServices.cases.comments.create(
          relatedCase.id,
          {
            type: 'alert',
            alertId: alert.id,
            index: alert.index,
            rule: { id: ruleId, name: ruleName },
            owner: 'securitySolution',
          },
          scoutSpace.id
        );

        await pageObjects.documentFlyout.openForRule(ruleName);
        await pageObjects.documentFlyout.expandInsightsSection();
        await pageObjects.correlationsTool.titleLink.click();
        await expect(pageObjects.correlationsTool.toolsFlyoutHeader).toBeVisible({
          timeout: TOOL_FLYOUT_TIMEOUT_MS,
        });

        await expect(pageObjects.correlationsTool.casesSectionTable).toContainText(caseTitle);
      }
    );

    spaceTest(
      'the overview count of alerts related by source event matches the tool section title',
      async ({ page, pageObjects }) => {
        await pageObjects.documentFlyout.openForRule(ruleName);
        await pageObjects.documentFlyout.expandInsightsSection();

        const overviewCount = (
          await page.testSubj
            .locator('securitySolutionFlyoutCorrelationsRelatedAlertsBySameSourceEventButton')
            .innerText()
        ).trim();
        expect(overviewCount).toMatch(/^\d+$/);

        await pageObjects.correlationsTool.titleLink.click();
        await expect(pageObjects.correlationsTool.toolsFlyoutHeader).toBeVisible({
          timeout: TOOL_FLYOUT_TIMEOUT_MS,
        });

        await expect(pageObjects.correlationsTool.sameSourceAlertsSectionTitle).toHaveText(
          new RegExp(`^${overviewCount} alerts? related by source event`)
        );
      }
    );
  }
);

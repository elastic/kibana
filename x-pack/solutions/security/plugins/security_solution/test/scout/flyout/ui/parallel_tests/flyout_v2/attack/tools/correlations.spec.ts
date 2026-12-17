/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest, tags, CUSTOM_QUERY_RULE } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { getFlyoutV2Kinds } from '../../../../fixtures/alerts';
import {
  cleanupAttackToolsSource,
  createAttackForRuleAlerts,
  createAttackToolsSource,
  deleteAttacksForAlerts,
  type AttackDocument,
} from '../../../../fixtures/attacks';

// Opening an attack loads the whole attacks page, then fetches the attack.
const FLYOUT_OPEN_TIMEOUT_MS = 30_000;

/**
 * The attack flyout's correlations tool, over an attack built from real alerts (the seeded attacks
 * point at synthetic alert ids, which the tool cannot resolve).
 */
spaceTest.describe(
  'Attack flyout v2 — correlations tool',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    let ruleName: string;
    let attack: AttackDocument & { alertIds: string[] };

    spaceTest.beforeEach(
      async ({ apiServices, browserAuth, esClient, kbnClient, scoutSpace }, testInfo) => {
        // Rule execution can be slow under parallel load.
        testInfo.setTimeout(testInfo.timeout + 120_000);

        const { sourceIndex } = await createAttackToolsSource(esClient, scoutSpace.id);
        ruleName = `${CUSTOM_QUERY_RULE.name}_${scoutSpace.id}_${Date.now()}`;
        await apiServices.detectionRule.createCustomQueryRule({
          ...CUSTOM_QUERY_RULE,
          name: ruleName,
          index: [sourceIndex],
        });
        await apiServices.detectionAlerts.waitForAlerts(ruleName, 1, 120_000);
        attack = await createAttackForRuleAlerts({
          esClient,
          kbnClient,
          spaceId: scoutSpace.id,
          ruleName,
          title: `Scout attack correlations ${Date.now()}`,
        });

        await browserAuth.loginAsPlatformEngineer();
      }
    );

    spaceTest.afterEach(async ({ apiServices, esClient, scoutSpace }) => {
      try {
        await deleteAttacksForAlerts(esClient, scoutSpace.id, attack?.alertIds ?? []);
        await apiServices.detectionRule.deleteAll();
        await apiServices.detectionAlerts.deleteAll();
      } finally {
        await cleanupAttackToolsSource(esClient, scoutSpace.id);
      }
    });

    spaceTest(
      'lists the related alerts, and a row opens the alert as a child of the tool',
      async ({ page, pageObjects }) => {
        const { attackFlyout, documentFlyout } = pageObjects;

        await page.gotoApp(`security/attacks/redirect/${encodeURIComponent(attack.id)}`, {
          params: { index: attack.index, timestamp: attack.timestamp },
        });
        await expect(attackFlyout.title).toHaveText(attack.title, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });

        await attackFlyout.expandInsightsSection();
        await attackFlyout.correlationsLink.click();

        await expect(attackFlyout.correlationsTool).toBeVisible();
        // The source fixture holds a single event, so the attack has exactly one related alert.
        expect(attack.alertIds).toHaveLength(1);
        await expect(attackFlyout.correlationsTool).toContainText('1 alert related to this attack');
        await expect(attackFlyout.correlationsTable).toContainText(ruleName);
        await expect(attackFlyout.correlationsAlertPreviewButtons).toHaveCount(1);
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual(['attackCorrelations']);

        await attackFlyout.correlationsAlertPreviewButtons.click();
        await documentFlyout.waitForChildDocumentFlyout();
        await expect(documentFlyout.childDocumentAlertTitle).toContainText(ruleName);
        await expect
          .poll(() => getFlyoutV2Kinds(page.url()))
          .toStrictEqual(['attackCorrelations', 'document']);

        // Escape closes only the child alert; the tool stays.
        await documentFlyout.closeChildDocumentFlyout();
        await expect(attackFlyout.correlationsTool).toBeVisible();
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual(['attackCorrelations']);
      }
    );
  }
);

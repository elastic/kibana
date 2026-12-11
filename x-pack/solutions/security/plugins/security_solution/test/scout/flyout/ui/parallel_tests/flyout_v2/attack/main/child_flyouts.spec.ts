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
// The tools flyout can be slow to mount under parallel load.
const TOOL_FLYOUT_TIMEOUT_MS = 20_000;

/**
 * The attack flyout opened from elsewhere in a flyout stack: as the child of the document
 * correlations tool, and as the flyout a tool's Back returns to. The attack is built from a real
 * alert, which the attack generator links back to the attack through `kibana.alert.attack_ids`.
 */
spaceTest.describe(
  'Attack flyout v2 — child flyouts and history',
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
          title: `Scout attack child flyouts ${Date.now()}`,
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

    // FIXME: the related-attacks row passes the attack's concrete `.internal.…-000001` backing
    // index, and the attack flyout cannot fetch the attack by it ("Unable to fetch attack
    // document"). This is the same \`useAttackDetails\` issue as the copied share link
    // (entry_links.spec.ts). Un-fixme once #309317 lands.
    spaceTest.fixme(
      'a related attack in the document correlations tool opens as a child of the tool',
      async ({ page, pageObjects }) => {
        const { attackFlyout, correlationsTool, documentFlyout } = pageObjects;

        await documentFlyout.openForRule(ruleName);
        await documentFlyout.expandInsightsSection();
        await correlationsTool.titleLink.click();
        await expect(correlationsTool.toolsFlyoutHeader).toBeVisible({
          timeout: TOOL_FLYOUT_TIMEOUT_MS,
        });

        await expect(correlationsTool.relatedAttacksSectionTable).toContainText(attack.title);
        await expect(correlationsTool.relatedAttacksPreviewButtons).toHaveCount(1);
        await correlationsTool.relatedAttacksPreviewButtons.click();

        await expect(attackFlyout.title).toHaveText(attack.title, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        await expect
          .poll(() => getFlyoutV2Kinds(page.url()))
          .toStrictEqual(['documentCorrelations', 'attack']);

        // Escape closes only the attack; the tool stays.
        await page.keyboard.press('Escape');
        await expect(attackFlyout.title).toBeHidden();
        await expect(correlationsTool.toolsFlyoutHeader).toBeVisible();
        await expect
          .poll(() => getFlyoutV2Kinds(page.url()))
          .toStrictEqual(['documentCorrelations']);
      }
    );

    spaceTest(
      'Back on an attack tool returns to the attack flyout it was opened from',
      async ({ page, pageObjects }) => {
        const { attackFlyout } = pageObjects;

        await page.gotoApp(`security/attacks/redirect/${encodeURIComponent(attack.id)}`, {
          params: { index: attack.index, timestamp: attack.timestamp },
        });
        await expect(attackFlyout.title).toHaveText(attack.title, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });

        await attackFlyout.expandInsightsSection();
        await attackFlyout.correlationsLink.click();
        await expect(attackFlyout.correlationsTool).toBeVisible({
          timeout: TOOL_FLYOUT_TIMEOUT_MS,
        });

        await attackFlyout.correlationsToolBackButton.click();

        await expect(attackFlyout.correlationsTool).toBeHidden();
        await expect(attackFlyout.title).toHaveText(attack.title);
        // FIXME: as with the document flyout, Back closes the tool (its onClose clears
        // `flyoutV2`) but nothing writes the attack back. Assert `getFlyoutV2Kinds(page.url())`
        // equals ['attack'] once #309316 lands.
      }
    );
  }
);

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
  ATTACK_TOOLS_HOST_NAME,
  ATTACK_TOOLS_USER_NAME,
  cleanupAttackToolsSource,
  createAttackForRuleAlerts,
  createAttackToolsSource,
  deleteAttacksForAlerts,
  type AttackDocument,
} from '../../../../fixtures/attacks';

// Opening an attack loads the whole attacks page, then fetches the attack.
const FLYOUT_OPEN_TIMEOUT_MS = 30_000;

/**
 * The attack flyout's entities tool, over an attack built from a real alert whose source event
 * carries one host and one user.
 */
spaceTest.describe(
  'Attack flyout v2 — entities tool',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    let attack: AttackDocument & { alertIds: string[] };

    spaceTest.beforeEach(
      async ({ apiServices, browserAuth, esClient, kbnClient, scoutSpace }, testInfo) => {
        // Rule execution can be slow under parallel load.
        testInfo.setTimeout(testInfo.timeout + 120_000);

        const { sourceIndex } = await createAttackToolsSource(esClient, scoutSpace.id);
        const ruleName = `${CUSTOM_QUERY_RULE.name}_${scoutSpace.id}_${Date.now()}`;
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
          title: `Scout attack entities ${Date.now()}`,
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
      'lists the host and user of the related alerts, and each opens its entity flyout',
      async ({ page, pageObjects }) => {
        const { attackFlyout, hostFlyout, userFlyout } = pageObjects;

        await page.gotoApp(`security/attacks/redirect/${encodeURIComponent(attack.id)}`, {
          params: { index: attack.index, timestamp: attack.timestamp },
        });
        await expect(attackFlyout.title).toHaveText(attack.title, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });

        await attackFlyout.expandInsightsSection();
        await attackFlyout.entitiesLink.click();

        await expect(attackFlyout.entitiesTool).toBeVisible();
        await expect(attackFlyout.entitiesToolHostDetails).toContainText(ATTACK_TOOLS_HOST_NAME);
        await expect(attackFlyout.entitiesToolUserDetails).toContainText(ATTACK_TOOLS_USER_NAME);
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual(['attackEntities']);

        await attackFlyout.entitiesToolHostLink.click();
        await hostFlyout.waitForHostFlyout();
        await expect(hostFlyout.title).toHaveText(ATTACK_TOOLS_HOST_NAME);

        // Escape closes the host flyout only; the tool stays and its user link works too.
        await page.keyboard.press('Escape');
        await expect(hostFlyout.header).toBeHidden();
        await expect(attackFlyout.entitiesTool).toBeVisible();

        await attackFlyout.entitiesToolUserLink.click();
        await userFlyout.waitForUserFlyout();
        await expect(userFlyout.title).toHaveText(ATTACK_TOOLS_USER_NAME);
      }
    );
  }
);

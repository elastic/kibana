/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { encode } from '@kbn/rison';
import { spaceTest, tags } from '@kbn/scout-security';
import type { ScoutPage } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { LEGACY_FLYOUT_URL_PARAM, getFlyoutV2Kinds } from '../../../../fixtures/alerts';
import { getSeededScheduledAttack, type AttackDocument } from '../../../../fixtures/attacks';

// Entry links load the whole attacks page, then fetch the attack before the flyout opens.
const FLYOUT_OPEN_TIMEOUT_MS = 30_000;
const SHARE_BUTTON_TEST_SUBJ = 'attack-flyout-v2-header-share-button';

/**
 * Clicks the attack flyout's "Copy link to attack" button and returns the copied URL. EUI copies by
 * selecting a hidden node and running `document.execCommand('copy')`, so read the selection then
 * instead of the system clipboard (which a headless browser may not expose).
 */
const copyShareLink = async (page: ScoutPage): Promise<string> => {
  await page.evaluate(() => {
    const execCommand = document.execCommand.bind(document);
    document.execCommand = (commandId: string, showUI?: boolean, value?: string) => {
      document.body.dataset.scoutCopied = String(window.getSelection());
      return execCommand(commandId, showUI, value);
    };
  });
  await page.testSubj.click(SHARE_BUTTON_TEST_SUBJ);
  return page.evaluate(() => document.body.dataset.scoutCopied ?? '');
};

/**
 * Links that land on the attack flyout from outside the attacks table: the attack redirect route
 * (what the flyout's "Copy link to attack" button copies), a reload of a `flyoutV2` URL, and the
 * pre-v2 `?flyout=` URLs that bookmarks still carry.
 */
spaceTest.describe(
  'Attack flyout v2 — entry links',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    let attack: AttackDocument;

    spaceTest.beforeAll(async ({ apiServices, esClient, scoutSpace }) => {
      await apiServices.attackDiscovery.seedAttackData();
      // Without a schedule the attacks page shows its onboarding state instead of the table.
      await apiServices.attackDiscovery.seedAttackSchedule();
      attack = await getSeededScheduledAttack(esClient, scoutSpace.id);
    });

    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsPlatformEngineer();
    });

    spaceTest.afterAll(async ({ scoutSpace }) => {
      await scoutSpace.savedObjects.cleanStandardList();
    });

    spaceTest(
      'attack redirect link opens the attacks page with the attack flyout, restored on reload',
      async ({ page, pageObjects }) => {
        const { attackFlyout } = pageObjects;

        await page.gotoApp(`security/attacks/redirect/${encodeURIComponent(attack.id)}`, {
          params: { index: attack.index, timestamp: attack.timestamp },
        });

        await expect(attackFlyout.title).toHaveText(attack.title, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        await expect(page).toHaveURL(/\/app\/security\/attacks\?/);
        expect(getFlyoutV2Kinds(page.url())).toStrictEqual(['attack']);

        await page.reload();
        await expect(attackFlyout.title).toHaveText(attack.title, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        expect(getFlyoutV2Kinds(page.url())).toStrictEqual(['attack']);

        await page.keyboard.press('Escape');
        await expect(attackFlyout.title).toBeHidden();
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual([]);
      }
    );

    spaceTest(
      'legacy flyout link with an attack right panel opens the attack flyout',
      async ({ page, pageObjects }) => {
        const legacyState = {
          right: {
            id: 'attack-details-right',
            params: { attackId: attack.id, indexName: attack.index },
          },
        };

        await page.gotoApp('security/attacks', {
          params: { [LEGACY_FLYOUT_URL_PARAM]: encode(legacyState) },
        });

        await expect(pageObjects.attackFlyout.title).toHaveText(attack.title, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        await expect
          .poll(() => new URL(page.url()).searchParams.has(LEGACY_FLYOUT_URL_PARAM))
          .toBe(false);
        // FIXME: as with the document flyout, a right-only legacy link does not write `flyoutV2`, so
        // a reload loses the flyout. Assert `getFlyoutV2Kinds(page.url())` equals ['attack'] once
        // the legacy interop writes it.
      }
    );

    spaceTest(
      'legacy flyout link with an attack left panel opens the tool as root and the attack as its child',
      async ({ page, pageObjects }) => {
        const { attackFlyout } = pageObjects;
        const legacyState = {
          right: {
            id: 'attack-details-right',
            params: { attackId: attack.id, indexName: attack.index },
          },
          left: {
            id: 'attack-details-left',
            params: { attackId: attack.id, indexName: attack.index },
            path: { tab: 'insights', subTab: 'correlation' },
          },
        };

        await page.gotoApp('security/attacks', {
          params: { [LEGACY_FLYOUT_URL_PARAM]: encode(legacyState) },
        });

        await expect(attackFlyout.correlationsTool).toBeVisible({
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        await expect(attackFlyout.title).toHaveText(attack.title);
        await expect
          .poll(() => getFlyoutV2Kinds(page.url()))
          .toStrictEqual(['attackCorrelations', 'attack']);
        expect(new URL(page.url()).searchParams.has(LEGACY_FLYOUT_URL_PARAM)).toBe(false);
      }
    );

    // FIXME: the copied link carries the attack's concrete `.internal.…-000001` backing index, and
    // the attack flyout cannot fetch the attack by it ("Unable to fetch attack document"):
    // `useAttackDetails` reads through `useTimelineEventsDetails`, which does not resolve a concrete
    // backing index (the document flyout moved to `useEsDocSearch` for the same reason). Un-fixme
    // once the share link round-trips.
    spaceTest.fixme(
      'copied share link reopens the same attack flyout',
      async ({ page, pageObjects }) => {
        const { detectionsAttackDiscoveryPage, attackFlyout } = pageObjects;

        await detectionsAttackDiscoveryPage.navigateToAttacksPage();
        await detectionsAttackDiscoveryPage.collapseKpisSection();
        await detectionsAttackDiscoveryPage.attacksTableSection.scrollIntoViewIfNeeded();
        await detectionsAttackDiscoveryPage.openFirstAttackDetailsFromTable();
        await expect(attackFlyout.title).toBeVisible({ timeout: FLYOUT_OPEN_TIMEOUT_MS });
        const title = await attackFlyout.title.innerText();

        const shareLink = await copyShareLink(page);
        expect(shareLink).toContain('/app/security/attacks/redirect/');

        await page.goto(shareLink);
        await expect(attackFlyout.title).toHaveText(title, { timeout: FLYOUT_OPEN_TIMEOUT_MS });
      }
    );
  }
);

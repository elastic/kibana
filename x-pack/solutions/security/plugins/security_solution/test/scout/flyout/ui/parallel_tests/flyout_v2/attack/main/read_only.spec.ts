/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest, tags } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { getSeededScheduledAttack, type AttackDocument } from '../../../../fixtures/attacks';

// Opening an attack loads the whole attacks page, then fetches the attack.
const FLYOUT_OPEN_TIMEOUT_MS = 30_000;
const ADD_TO_CASE_TEST_SUBJ = 'attack-add-to-case';

/**
 * The attack flyout for a read-only user (`viewer`): the attack still opens, but the header and
 * footer offer none of the writes (status, assignees, cases). A `t1_analyst` is not read-only: it
 * can still change an attack's status.
 */
spaceTest.describe(
  'Attack flyout v2 — read-only user',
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
      await browserAuth.loginAsSecurityRole('viewer');
    });

    spaceTest.afterAll(async ({ scoutSpace }) => {
      await scoutSpace.savedObjects.cleanStandardList();
    });

    spaceTest(
      'shows the attack without the status, assignees and case actions',
      async ({ page, pageObjects }) => {
        const { attackFlyout } = pageObjects;
        await page.gotoApp(`security/attacks/redirect/${encodeURIComponent(attack.id)}`, {
          params: { index: attack.index, timestamp: attack.timestamp },
        });
        await expect(attackFlyout.title).toHaveText(attack.title, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });

        await expect(attackFlyout.statusBadge).toBeVisible();
        await expect(attackFlyout.statusChangeButton).toHaveCount(0);
        await expect(attackFlyout.assigneesEmpty).toBeVisible();
        await expect(attackFlyout.assigneesAddButton).toHaveCount(0);

        await attackFlyout.openTakeActionMenu();
        await expect(attackFlyout.takeActionItem(ADD_TO_CASE_TEST_SUBJ)).toHaveCount(0);
      }
    );
  }
);

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/ui';

import { test } from '../fixtures';
import { mockEmptySnapshotRestoreLists } from '../fixtures/mocks';

// Modals, flyouts, and context menus render in EUI portals outside .kbnAppWrapper.
const A11Y_SELECTORS = ['.kbnAppWrapper', '[data-euiportal="true"]'];

// Local only, and in its own file so it can carry a narrower tag than its `a11y.spec.ts` sibling:
// every ECH deployment ships the managed `found-snapshots` repository, so the empty-state UI this
// scans never renders there.
test.describe(
  'Snapshot & Restore — accessibility (no repositories registered)',
  { tag: ['@local-stateful-classic'] },
  () => {
    test('empty state: all tabs have no a11y violations', async ({
      page,
      browserAuth,
      pageObjects,
    }) => {
      const { snapshotRestore } = pageObjects;
      // The tab action buttons also render above populated tables, so scope them to the empty prompt.
      const emptyPromptWith = (actionTestSubj: string) =>
        page.testSubj.locator('emptyPrompt').filter({ has: page.testSubj.locator(actionTestSubj) });

      // Other specs may leave repositories behind, so don't rely on the cluster being empty.
      await mockEmptySnapshotRestoreLists(page);
      await browserAuth.loginAsAdmin();
      await snapshotRestore.goto();

      await test.step('snapshots tab (empty)', async () => {
        const { violations } = await page.checkA11y({ include: A11Y_SELECTORS });
        expect(violations).toStrictEqual([]);
      });

      await test.step('repositories tab (empty)', async () => {
        await snapshotRestore.navToRepositories();
        await expect(emptyPromptWith('registerRepositoryButton')).toBeVisible();
        const { violations } = await page.checkA11y({ include: A11Y_SELECTORS });
        expect(violations).toStrictEqual([]);
      });

      await test.step('policies tab (empty)', async () => {
        await snapshotRestore.navToPolicies();
        await expect(emptyPromptWith('createPolicyButton')).toBeVisible();
        const { violations } = await page.checkA11y({ include: A11Y_SELECTORS });
        expect(violations).toStrictEqual([]);
      });

      await test.step('restore status tab (empty)', async () => {
        await snapshotRestore.navToRestoreStatus();
        const { violations } = await page.checkA11y({ include: A11Y_SELECTORS });
        expect(violations).toStrictEqual([]);
      });
    });
  }
);

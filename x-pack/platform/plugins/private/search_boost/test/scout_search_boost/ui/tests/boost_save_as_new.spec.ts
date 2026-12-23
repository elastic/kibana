/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/ui';
import { deleteBoostItems, getBoostItem, getBoostTestData } from '../../common/boost_test_data';
import { SEARCH_BOOST_MANAGE_ROLE } from '../../common/roles';
import { test } from '../fixtures';

// Each run has its own names, so runs sharing a server don't delete each other's data.
const testData = getBoostTestData(`scout-ui-save-as-new-${Date.now().toString(36)}`);

const profileCopy = `${testData.indicesProfile}-copy`;

test.describe('Search boost save as new', { tag: ['@local-serverless-vectordb'] }, () => {
  test.beforeAll(async ({ esClient }) => {
    await testData.setUp(esClient);
  });

  test.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginWithCustomRole(SEARCH_BOOST_MANAGE_ROLE);
  });

  test.afterAll(async ({ esClient }) => {
    await deleteBoostItems(esClient, { profiles: [profileCopy] });
    await testData.tearDown(esClient);
  });

  test('confirms changes to a profile in use, or saves them as a new profile', async ({
    page,
    pageObjects,
    esClient,
  }) => {
    const { searchBoost } = pageObjects;
    const { profilesTable, profileFlyout, updateProfileModal } = searchBoost;
    const pinned = profileFlyout.getByTestId('searchBoostProfileFlyoutPinned');
    const saveChanges = profileFlyout.getByTestId('searchBoostProfileFlyoutSave-saveChanges');
    const confirmSave = updateProfileModal.getByRole('button', { name: 'Save', exact: true });

    await searchBoost.gotoTab('profiles');
    await searchBoost.search(testData.namespace);

    await test.step('lists what the changes affect before saving them', async () => {
      await searchBoost.openEdit(profilesTable, testData.indicesProfile);
      await pinned.check();
      await saveChanges.click();

      await expect(
        updateProfileModal.getByRole('heading', {
          name: `Update boost profile "${testData.indicesProfile}"?`,
        })
      ).toBeVisible();
      await expect(
        updateProfileModal.getByTestId('searchBoostUpdateProfileModalTable')
      ).toContainText(testData.productsIndex);
    });

    await test.step('has no accessibility violations', async () => {
      const { violations } = await page.checkA11y({
        include: ['[data-test-subj="searchBoostUpdateProfileModal"]'],
      });
      expect(violations).toStrictEqual([]);
    });

    await test.step('goes back to the changes on Cancel', async () => {
      await updateProfileModal.getByRole('button', { name: 'Cancel' }).click();

      await expect(updateProfileModal).toBeHidden();
      await expect(pinned).toBeChecked();
    });

    await test.step('saves the changes as a new profile, leaving the original as it was', async () => {
      await saveChanges.click();
      await updateProfileModal.getByTestId('searchBoostUpdateProfileSaveAsNew').click();
      await expect(updateProfileModal.getByTestId('searchBoostSaveAsNewName')).toHaveValue(
        profileCopy
      );
      await confirmSave.click();

      await expect(profileFlyout).toBeHidden();
      await expect(searchBoost.toast(`Saved boost profile "${profileCopy}"`)).toBeVisible();
      await expect(searchBoost.row(profilesTable, profileCopy)).toBeVisible();
      expect(await getBoostItem(esClient, 'profile', profileCopy)).toMatchObject({
        pinned: expect.stringMatching(/^true$/),
      });
      expect(await getBoostItem(esClient, 'profile', testData.indicesProfile)).toMatchObject({
        pinned: expect.stringMatching(/^false$/),
      });
    });

    await test.step('saves the changes over the profile on Save', async () => {
      await searchBoost.openEdit(profilesTable, testData.indicesProfile);
      await pinned.check();
      await saveChanges.click();
      await confirmSave.click();

      await expect(profileFlyout).toBeHidden();
      await expect(
        searchBoost.toast(`Saved boost profile "${testData.indicesProfile}"`)
      ).toBeVisible();
      expect(await getBoostItem(esClient, 'profile', testData.indicesProfile)).toMatchObject({
        pinned: expect.stringMatching(/^true$/),
      });
    });
  });
});

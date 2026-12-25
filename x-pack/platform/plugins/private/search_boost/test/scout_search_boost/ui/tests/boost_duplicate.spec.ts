/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import type { BoostProfile } from '../../../../common/types';
import { deleteBoostItems, getBoostTestData } from '../../common/boost_test_data';
import { SEARCH_BOOST_MANAGE_ROLE, SEARCH_BOOST_READ_ROLE } from '../../common/roles';
import { test } from '../fixtures';

// Each run has its own names, so runs sharing a server don't delete each other's data.
const testData = getBoostTestData(`scout-ui-duplicate-${Date.now().toString(36)}`);

const profileCopy = `${testData.indicesProfile}-copy`;
const dataStreamsProfileCopy = `${testData.dataStreamsProfile}-copy`;
const ruleCopy = `${testData.exactRule}-copy`;
// The suggested name of an Elastic-managed profile's copy isn't in the suite's namespace.
const managedProfileCopy = `${testData.namespace}-managed-copy`;

/** An Elastic-managed indices profile. Which ones Elasticsearch has depends on the project. */
const getManagedIndicesProfile = async (esClient: EsClient): Promise<string> => {
  // The response keys each profile by its name.
  const profiles = await esClient.transport.request<
    Record<string, Pick<BoostProfile, 'is_builtin' | 'type'>>
  >({ method: 'GET', path: '/_boost/profile' });
  const managed = Object.entries(profiles).find(
    ([, { is_builtin: isBuiltin, type }]) => isBuiltin && type === 'indices'
  );
  if (!managed) {
    throw new Error('Elasticsearch returned no Elastic-managed indices profile');
  }
  return managed[0];
};

test.describe('Search boost duplicate', { tag: ['@local-serverless-vectordb'] }, () => {
  test.beforeAll(async ({ esClient }) => {
    await testData.setUp(esClient);
  });

  test.afterAll(async ({ esClient }) => {
    await deleteBoostItems(esClient, {
      rules: [ruleCopy],
      profiles: [profileCopy, dataStreamsProfileCopy, managedProfileCopy],
    });
    await testData.tearDown(esClient);
  });

  test('duplicates profiles and rules', async ({ browserAuth, esClient, page, pageObjects }) => {
    const { searchBoost, toasts } = pageObjects;
    const { profilesTable, rulesTable } = searchBoost;
    const profileFlyout = page.getByTestId('searchBoostProfileFlyout');
    const profileName = profileFlyout.getByTestId('searchBoostProfileFlyoutName');
    const ruleFlyout = page.getByTestId('searchBoostRuleFlyout');
    await browserAuth.loginWithCustomRole(SEARCH_BOOST_MANAGE_ROLE);

    await test.step('duplicates a custom profile under the suggested name', async () => {
      await searchBoost.gotoTab('profiles');
      await searchBoost.search(testData.namespace);
      await searchBoost.clickRowAction(
        profilesTable,
        testData.indicesProfile,
        'searchBoostDuplicateProfile'
      );

      await expect(
        profileFlyout.getByRole('heading', {
          name: `Duplicate boost profile "${testData.indicesProfile}"`,
        })
      ).toBeVisible();
      await expect(profileName).toHaveValue(profileCopy);
      await expect(profileFlyout.getByTestId('searchBoostProfileFlyoutType')).toHaveText('Indices');
      await profileFlyout.getByTestId('searchBoostProfileFlyoutSave-save').click();

      await toasts.waitForToastWithText(`Saved boost profile "${profileCopy}"`);

      await searchBoost.dismissToasts();
      await expect(profileFlyout).toBeHidden();
      await expect(searchBoost.row(profilesTable, profileCopy)).toBeVisible();
    });

    await test.step('shows the Elasticsearch error for a name already in use', async () => {
      await searchBoost.clickRowAction(
        profilesTable,
        testData.indicesProfile,
        'searchBoostDuplicateProfile'
      );
      await profileName.fill(testData.dataStreamsProfile);
      await profileFlyout.getByTestId('searchBoostProfileFlyoutSave-save').click();

      await expect(
        profileFlyout.getByText('A boost profile with this name already exists.')
      ).toBeVisible();
      await profileFlyout.getByTestId('searchBoostProfileFlyoutCancel').click();
      await expect(profileFlyout).toBeHidden();
    });

    await test.step('duplicates a data streams profile, keeping its type', async () => {
      await searchBoost.clickRowAction(
        profilesTable,
        testData.dataStreamsProfile,
        'searchBoostDuplicateProfile'
      );

      await expect(profileName).toHaveValue(dataStreamsProfileCopy);
      await expect(profileFlyout.getByTestId('searchBoostProfileFlyoutType')).toHaveText(
        'Data streams'
      );
      await profileFlyout.getByTestId('searchBoostProfileFlyoutSave-save').click();

      await toasts.waitForToastWithText(`Saved boost profile "${dataStreamsProfileCopy}"`);

      await searchBoost.dismissToasts();
      await expect(profileFlyout).toBeHidden();
      await expect(searchBoost.row(profilesTable, dataStreamsProfileCopy)).toBeVisible();
    });

    await test.step('duplicates an Elastic-managed profile from its details page', async () => {
      const managedProfile = await getManagedIndicesProfile(esClient);
      await searchBoost.gotoDetails('profiles', managedProfile);
      await searchBoost.openHeaderMenu();
      await expect(page.getByTestId('searchBoostDetailsDeleteProfile')).toBeHidden();
      await page.getByTestId('searchBoostDetailsDuplicateProfile').click();

      // A converted profile's name loses its leading underscore in the copy's name.
      const copyStem = managedProfile.replace(/^_+/, '');
      await expect.poll(() => profileName.inputValue()).toContain(`${copyStem}-copy`);
      await profileName.fill(managedProfileCopy);
      await profileFlyout.getByTestId('searchBoostProfileFlyoutSave-save').click();

      await toasts.waitForToastWithText(`Saved boost profile "${managedProfileCopy}"`);

      await searchBoost.dismissToasts();
      await searchBoost.gotoTab('profiles');
      await searchBoost.search(managedProfileCopy);
      await expect(searchBoost.row(profilesTable, managedProfileCopy)).toBeVisible();
    });

    await test.step('has no accessibility violations in the rule flyout', async () => {
      await searchBoost.gotoTab('rules');
      await searchBoost.search(testData.namespace);
      await searchBoost.clickRowAction(rulesTable, testData.exactRule, 'searchBoostDuplicateRule');
      await expect(ruleFlyout.getByTestId('searchBoostRuleFlyoutName')).toHaveValue(ruleCopy);

      const { violations } = await page.checkA11y({
        include: ['[data-test-subj="searchBoostRuleFlyout"]'],
      });
      expect(violations).toStrictEqual([]);
    });

    await test.step('duplicates a rule under the suggested name', async () => {
      await expect(
        ruleFlyout.getByText(
          "Lists only indices profiles, since a duplicate keeps the rule's type."
        )
      ).toBeVisible();
      // The copy keeps the pattern and priority, so it ties with its source until one changes.
      await expect(ruleFlyout.getByText(`Ties with rule "${testData.exactRule}".`)).toBeVisible();
      await ruleFlyout.getByTestId('searchBoostRuleFlyoutPriority').fill('1');
      await expect(ruleFlyout.getByText(/^Ties with rule/)).toBeHidden();
      await ruleFlyout.getByTestId('searchBoostRuleFlyoutSave').click();

      await toasts.waitForToastWithText(`Created boost rule "${ruleCopy}"`);
      await expect(ruleFlyout).toBeHidden();
      await expect(searchBoost.row(rulesTable, ruleCopy)).toBeVisible();
    });
  });

  test("doesn't offer duplicating to users who can only read", async ({
    browserAuth,
    pageObjects,
  }) => {
    const { searchBoost } = pageObjects;
    await browserAuth.loginWithCustomRole(SEARCH_BOOST_READ_ROLE);
    await searchBoost.gotoTab('profiles');
    await searchBoost.search(testData.namespace);

    const row = searchBoost.row(searchBoost.profilesTable, testData.indicesProfile);
    await expect(row).toBeVisible();
    await expect(row.getByTestId('searchBoostDuplicateProfile')).toHaveCount(0);
    await expect(row.getByRole('button', { name: /^All actions/ })).toHaveCount(0);
  });
});

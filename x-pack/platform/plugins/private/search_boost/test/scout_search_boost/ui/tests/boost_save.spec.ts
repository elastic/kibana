/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/ui';
import { isBoostFixed } from '../../../../common/profile_validation';
import { deleteBoostItems, getBoostItem, getBoostTestData } from '../../common/boost_test_data';
import type { ValidBoosts } from '../../common/elasticsearch';
import type {
  FieldAccess,
  ProfileFieldAccess,
  ProfileRestrictions,
} from '../../../../common/profile_restrictions';
import {
  getEsBoostLimits,
  getEsProfileFieldAccess,
  getEsProfileRestrictions,
  getValidBoosts,
  isReturnedByEs,
} from '../../common/elasticsearch';
import { SEARCH_BOOST_MANAGE_ROLE } from '../../common/roles';
import { test } from '../fixtures';

// Each run has its own names, so runs sharing a server don't delete each other's data.
const testData = getBoostTestData(`scout-ui-save-${Date.now().toString(36)}`);

const names = {
  indicesProfile: `${testData.namespace}-new-fast`,
  dataStreamsProfile: `${testData.namespace}-new-recent`,
  rule: `${testData.namespace}-new-rule`,
  ruleWithNewProfile: `${testData.namespace}-new-rule-with-profile`,
  profileForRule: `${testData.namespace}-new-profile-for-rule`,
  profileThenRule: `${testData.namespace}-new-profile-then-rule`,
  ruleAfterProfile: `${testData.namespace}-new-rule-after-profile`,
};

// Matches no index, so the rules don't change what other suites' data falls back to.
const indexPatternOf = (name: string) => `${name}-*`;

const profileSavedToast = (name: string) => `Saved boost profile "${name}"`;

test.describe('Search boost create and edit', { tag: ['@local-serverless-vectordb'] }, () => {
  let indicesBoosts: ValidBoosts;
  let isIndicesBoostFixed: boolean;
  let fieldAccess: ProfileFieldAccess;
  let restrictions: ProfileRestrictions;
  // What pinned saves as after the edit unchecks it, by its access in the UI.
  let expectedPinned: Record<FieldAccess, string | undefined>;

  // A fixed boost opens read-only on its value, so the test leaves it.
  const getIndicesProfileForm = (name: string) =>
    isIndicesBoostFixed
      ? { name }
      : { name, minBoost: indicesBoosts.minBoost, maxBoost: indicesBoosts.maxBoost };

  test.beforeAll(async ({ esClient }) => {
    await testData.setUp(esClient);
    const limits = await getEsBoostLimits(esClient);
    indicesBoosts = getValidBoosts(limits.indices);
    isIndicesBoostFixed = isBoostFixed(limits.indices);
    fieldAccess = await getEsProfileFieldAccess(esClient);
    restrictions = await getEsProfileRestrictions(esClient);
    expectedPinned = {
      public: 'false',
      read_only: 'true',
      // Pinned hidden because prewarm is private still comes back with its default.
      private: isReturnedByEs(restrictions, 'indices.pinned') ? 'true' : undefined,
    };
  });

  test.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginWithCustomRole(SEARCH_BOOST_MANAGE_ROLE);
  });

  test.afterAll(async ({ esClient }) => {
    await deleteBoostItems(esClient, {
      rules: [names.rule, names.ruleWithNewProfile, names.ruleAfterProfile],
      profiles: [
        names.indicesProfile,
        names.dataStreamsProfile,
        names.profileForRule,
        names.profileThenRule,
      ],
    });
    await testData.tearDown(esClient);
  });

  test('creates and edits an indices profile', async ({ page, pageObjects, esClient }) => {
    const { searchBoost } = pageObjects;
    const { profilesTable, profileFlyout } = searchBoost;
    await searchBoost.gotoTab('profiles');

    await test.step('has no accessibility violations', async () => {
      await page.getByTestId('searchBoostCreateProfile').click();
      await expect(profileFlyout).toBeVisible();
      const { violations } = await page.checkA11y({
        include: ['[data-test-subj="searchBoostProfileFlyout"]'],
      });
      expect(violations).toStrictEqual([]);
    });

    await test.step('creates the profile, leaving out the fields that are not public', async () => {
      await searchBoost.fillIndicesProfile(getIndicesProfileForm(names.indicesProfile));
      await profileFlyout.getByTestId('searchBoostProfileFlyoutSave-save').click();

      await expect(profileFlyout).toBeHidden();
      await expect(searchBoost.toast(profileSavedToast(names.indicesProfile))).toBeVisible();
      await searchBoost.search(testData.namespace);
      await expect(searchBoost.row(profilesTable, names.indicesProfile)).toBeVisible();

      // The save succeeding shows the fields that aren't public were left out, since
      // Elasticsearch rejects them. Fields that aren't private in Elasticsearch come back with their defaults.
      const saved = await getBoostItem(esClient, 'profile', names.indicesProfile);
      expect(saved).toMatchObject({
        type: 'indices',
        min_boost: indicesBoosts.minBoost,
        max_boost: indicesBoosts.maxBoost,
      });
      const shownFields = (['prewarm', 'pinned'] as const).filter((field) =>
        isReturnedByEs(restrictions, `indices.${field}`)
      );
      expect({ prewarm: saved?.prewarm, pinned: saved?.pinned }).toStrictEqual({
        prewarm: undefined,
        pinned: undefined,
        ...Object.fromEntries(shownFields.map((field) => [field, 'true'])),
      });
    });

    await test.step('edits the profile', async () => {
      await searchBoost.openEdit(profilesTable, names.indicesProfile);
      await expect(profileFlyout).toContainText(`Edit boost profile "${names.indicesProfile}"`);
      const saveChanges = profileFlyout.getByTestId('searchBoostProfileFlyoutSave-saveChanges');
      // The form, and with it its fields, shows once the boost settings load.
      await expect(saveChanges).toBeVisible();
      const pinned = profileFlyout.getByTestId('searchBoostProfileFlyoutPinned');
      const pinnedAccess = fieldAccess.indices.pinned;
      expect(await searchBoost.getFieldAccess(pinned)).toBe(pinnedAccess);
      await searchBoost.uncheckIfEditable(pinned);
      await saveChanges.click();

      await expect(profileFlyout).toBeHidden();
      await expect(searchBoost.toast(profileSavedToast(names.indicesProfile))).toBeVisible();
      expect((await getBoostItem(esClient, 'profile', names.indicesProfile))?.pinned).toBe(
        expectedPinned[pinnedAccess]
      );
    });
  });

  test('creates and edits a data streams profile', async ({ page, pageObjects, esClient }) => {
    const { searchBoost } = pageObjects;
    const { profilesTable, profileFlyout } = searchBoost;
    await searchBoost.gotoTab('profiles');

    await test.step('creates the profile with the default periods', async () => {
      await page.getByTestId('searchBoostCreateProfile').click();
      await profileFlyout.getByTestId('searchBoostProfileFlyoutTypeOption-data_streams').click();
      await expect(
        profileFlyout.getByTestId('searchBoostProfileFlyoutOptionsSection')
      ).toBeHidden();
      await profileFlyout
        .getByTestId('searchBoostProfileFlyoutName')
        .fill(names.dataStreamsProfile);
      await profileFlyout.getByTestId('searchBoostProfileFlyoutSave-save').click();

      await expect(profileFlyout).toBeHidden();
      await searchBoost.search(testData.namespace);
      await expect(searchBoost.row(profilesTable, names.dataStreamsProfile)).toBeVisible();
      expect(await getBoostItem(esClient, 'profile', names.dataStreamsProfile)).toMatchObject({
        type: 'data_streams',
        recent: { max_age: '1d' },
        standard: { max_age: '7d' },
      });
    });

    await test.step('edits the age of the recent period', async () => {
      await searchBoost.openEdit(profilesTable, names.dataStreamsProfile);
      await profileFlyout.getByTestId('searchBoostProfileFlyoutMaxAge-recent').fill('2');
      await profileFlyout.getByTestId('searchBoostProfileFlyoutSave-saveChanges').click();

      await expect(profileFlyout).toBeHidden();
      expect(await getBoostItem(esClient, 'profile', names.dataStreamsProfile)).toMatchObject({
        recent: { max_age: '2d' },
      });
    });
  });

  test('creates and edits a rule', async ({ page, pageObjects, esClient }) => {
    const { searchBoost } = pageObjects;
    const { rulesTable, ruleFlyout } = searchBoost;
    await searchBoost.gotoTab('rules');

    await test.step('creates the rule', async () => {
      await page.getByTestId('searchBoostCreateRule').click();
      await searchBoost.fillRule({
        name: names.rule,
        profile: testData.indicesProfile,
        indexPattern: indexPatternOf(names.rule),
      });
      await searchBoost.saveRule();

      await expect(ruleFlyout).toBeHidden();
      await expect(searchBoost.toast(`Created boost rule "${names.rule}"`)).toBeVisible();
      await searchBoost.search(testData.namespace);
      await expect(searchBoost.row(rulesTable, names.rule)).toBeVisible();
      expect(await getBoostItem(esClient, 'rule', names.rule)).toMatchObject({
        boost_profile: testData.indicesProfile,
        index_pattern: indexPatternOf(names.rule),
        priority: 0,
      });
    });

    await test.step('edits the rule', async () => {
      await searchBoost.openEdit(rulesTable, names.rule);
      await expect(ruleFlyout).toContainText(`Edit boost rule "${names.rule}"`);
      // The profile's type is locked while editing, so the rule keeps an indices profile.
      await ruleFlyout
        .getByTestId('searchBoostRuleFlyoutIndexPattern')
        .fill(indexPatternOf(`${names.rule}-edited`));
      await ruleFlyout.getByTestId('searchBoostRuleFlyoutPriority').fill('3');
      await searchBoost.saveRule();

      await expect(ruleFlyout).toBeHidden();
      await expect(searchBoost.toast(`Saved boost rule "${names.rule}"`)).toBeVisible();
      expect(await getBoostItem(esClient, 'rule', names.rule)).toMatchObject({
        boost_profile: testData.indicesProfile,
        index_pattern: indexPatternOf(`${names.rule}-edited`),
        priority: 3,
      });
    });
  });

  test('creates a rule for the profile it just created with "Save and create rule"', async ({
    page,
    pageObjects,
    esClient,
  }) => {
    const { searchBoost } = pageObjects;
    const { profileFlyout, ruleFlyout } = searchBoost;
    await searchBoost.gotoTab('profiles');

    await test.step('saves the profile and opens the rule form with it chosen', async () => {
      await page.getByTestId('searchBoostCreateProfile').click();
      await searchBoost.fillIndicesProfile(getIndicesProfileForm(names.profileThenRule));
      await profileFlyout.getByTestId('searchBoostProfileFlyoutSave-saveAndCreateRule').click();

      await expect(profileFlyout).toBeHidden();
      await expect(ruleFlyout).toBeVisible();
      await expect(searchBoost.ruleProfileInput()).toHaveValue(names.profileThenRule);
      expect(await getBoostItem(esClient, 'profile', names.profileThenRule)).toBeDefined();
    });

    await test.step('creates the rule with the profile', async () => {
      await ruleFlyout.getByTestId('searchBoostRuleFlyoutName').fill(names.ruleAfterProfile);
      await ruleFlyout
        .getByTestId('searchBoostRuleFlyoutIndexPattern')
        .fill(indexPatternOf(names.ruleAfterProfile));
      await searchBoost.saveRule();

      await expect(ruleFlyout).toBeHidden();
      expect(await getBoostItem(esClient, 'rule', names.ruleAfterProfile)).toMatchObject({
        boost_profile: names.profileThenRule,
      });
    });
  });

  test('creates a profile from the rule form and uses it in the rule', async ({
    page,
    pageObjects,
    esClient,
  }) => {
    const { searchBoost } = pageObjects;
    const { ruleFlyout } = searchBoost;
    await searchBoost.gotoTab('rules');

    await test.step('opens the profile form from the rule form', async () => {
      await page.getByTestId('searchBoostCreateRule').click();
      await ruleFlyout.getByTestId('searchBoostRuleFlyoutName').fill(names.ruleWithNewProfile);
      await ruleFlyout.getByTestId('searchBoostRuleFlyoutCreateProfile').click();
      await expect(ruleFlyout.getByTestId('searchBoostProfileFlyoutName')).toBeVisible();
    });

    await test.step('saves the profile and returns to the rule with it chosen', async () => {
      await searchBoost.fillIndicesProfile(getIndicesProfileForm(names.profileForRule));
      await page.getByTestId('searchBoostProfileFlyoutSave-saveAndUse').click();

      await expect(ruleFlyout.getByTestId('searchBoostProfileFlyoutName')).toBeHidden();
      await expect(ruleFlyout.getByTestId('searchBoostRuleFlyoutName')).toHaveValue(
        names.ruleWithNewProfile
      );
      await expect(searchBoost.ruleProfileInput()).toHaveValue(names.profileForRule);
    });

    await test.step('creates the rule with the new profile', async () => {
      await ruleFlyout
        .getByTestId('searchBoostRuleFlyoutIndexPattern')
        .fill(indexPatternOf(names.ruleWithNewProfile));
      await searchBoost.saveRule();

      await expect(ruleFlyout).toBeHidden();
      expect(await getBoostItem(esClient, 'rule', names.ruleWithNewProfile)).toMatchObject({
        boost_profile: names.profileForRule,
      });
    });
  });
});

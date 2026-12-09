/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/ui';
import { getBoostTestData } from '../../common/boost_test_data';
import { SEARCH_BOOST_MANAGE_ROLE } from '../../common/roles';
import { test } from '../fixtures';

// Each run has its own names, so runs sharing a server don't delete each other's data.
const testData = getBoostTestData(`scout-ui-delete-${Date.now().toString(36)}`);

test.describe('Search boost delete', { tag: ['@local-serverless-vectordb'] }, () => {
  // Each test deletes some of the data, so each starts from all of it.
  test.beforeEach(async ({ esClient, browserAuth }) => {
    await testData.setUp(esClient);
    await browserAuth.loginWithCustomRole(SEARCH_BOOST_MANAGE_ROLE);
  });

  test.afterAll(async ({ esClient }) => {
    await testData.tearDown(esClient);
  });

  test('deletes a rule after showing what its index falls back to', async ({
    page,
    pageObjects,
  }) => {
    const { searchBoost } = pageObjects;
    const { rulesTable, deleteRuleModal } = searchBoost;
    await searchBoost.gotoTab('rules');
    await searchBoost.search(testData.namespace);

    await searchBoost.openDelete(rulesTable, testData.exactRule);

    await test.step('shows the index the rule applies to and the rule it falls back to', async () => {
      const fallback = deleteRuleModal.getByTestId('searchBoostDeleteRuleModalTableRow');
      await expect(fallback).toContainText(testData.productsIndex);
      await expect(fallback).toContainText(testData.patternRule);
      await expect(fallback).toContainText(testData.indicesProfile);
    });

    await test.step('has no accessibility violations', async () => {
      const { violations } = await page.checkA11y({
        include: ['[data-test-subj="searchBoostDeleteRuleModal"]'],
      });
      expect(violations).toStrictEqual([]);
    });

    await test.step('deletes the rule', async () => {
      await deleteRuleModal.getByRole('button', { name: 'Delete rule' }).click();
      await expect(deleteRuleModal).toBeHidden();
      await expect(page.getByText(`Deleted boost rule "${testData.exactRule}"`)).toBeVisible();
      await expect(searchBoost.row(rulesTable, testData.exactRule)).toBeHidden();
    });
  });

  test('deletes a profile along with the rule that uses it', async ({ page, pageObjects }) => {
    const { searchBoost } = pageObjects;
    const { profilesTable, rulesTable, deleteProfileModal } = searchBoost;
    await searchBoost.gotoTab('profiles');
    await searchBoost.search(testData.namespace);

    await searchBoost.openDelete(profilesTable, testData.dataStreamsProfile);

    await test.step('lists the rule that deleting the profile also deletes', async () => {
      const deletedRule = deleteProfileModal.getByTestId('searchBoostDeletedRule');
      await expect(deletedRule).toHaveText(new RegExp(`^${testData.dataStreamsRule}`));
      // Opened, so the accessibility check also covers what the rule applies to.
      await deletedRule.getByRole('button').click();
      await expect(
        deletedRule.getByTestId('searchBoostDeletedRuleTableRow').filter({
          hasText: testData.dataStream,
        })
      ).toBeVisible();
    });

    await test.step('has no accessibility violations', async () => {
      const { violations } = await page.checkA11y({
        include: ['[data-test-subj="searchBoostDeleteProfileModal"]'],
      });
      expect(violations).toStrictEqual([]);
    });

    await test.step('deletes the profile and its rule', async () => {
      await deleteProfileModal.getByRole('button', { name: 'Delete 1 profile and 1 rule' }).click();
      await expect(deleteProfileModal).toBeHidden();
      await expect(
        page.getByText(`Deleted boost profile "${testData.dataStreamsProfile}"`)
      ).toBeVisible();
      await expect(searchBoost.row(profilesTable, testData.dataStreamsProfile)).toBeHidden();

      await searchBoost.gotoTab('rules');
      await searchBoost.search(testData.namespace);
      await expect(searchBoost.row(rulesTable, testData.patternRule)).toBeVisible();
      await expect(searchBoost.row(rulesTable, testData.dataStreamsRule)).toBeHidden();
    });
  });

  test('deletes a rule from its details page and goes back to the rules', async ({
    page,
    pageObjects,
  }) => {
    const { searchBoost } = pageObjects;
    const { rulesTable, deleteRuleModal } = searchBoost;
    await searchBoost.gotoDetails('rules', testData.exactRule);
    await expect(searchBoost.ruleSettings).toBeVisible();

    await searchBoost.openHeaderDelete();
    await expect(deleteRuleModal.getByTestId('searchBoostDeleteRuleModalTableRow')).toContainText(
      testData.productsIndex
    );
    await deleteRuleModal.getByRole('button', { name: 'Delete rule' }).click();

    await expect(page.getByText(`Deleted boost rule "${testData.exactRule}"`)).toBeVisible();
    await expect(rulesTable).toBeVisible();
    await searchBoost.search(testData.namespace);
    await expect(searchBoost.row(rulesTable, testData.patternRule)).toBeVisible();
    await expect(searchBoost.row(rulesTable, testData.exactRule)).toBeHidden();
  });
});

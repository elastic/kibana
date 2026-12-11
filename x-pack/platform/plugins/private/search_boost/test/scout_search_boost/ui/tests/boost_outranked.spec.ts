/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/ui';
import { getBoostTestData } from '../../common/boost_test_data';
import { SEARCH_BOOST_MANAGE_ROLE, SEARCH_BOOST_READ_ROLE } from '../../common/roles';
import { test } from '../fixtures';

const testData = getBoostTestData('scout-ui-outranked');

test.describe('Search boost outranked matches', { tag: ['@local-serverless-vectordb'] }, () => {
  test.beforeAll(async ({ esClient }) => {
    await testData.setUp(esClient);
  });

  test.afterAll(async ({ esClient }) => {
    await testData.tearDown(esClient);
  });

  test('shows the rule that outranks a match in the rule details', async ({
    browserAuth,
    page,
    pageObjects,
  }) => {
    const { searchBoost } = pageObjects;
    await browserAuth.loginWithCustomRole(SEARCH_BOOST_READ_ROLE);
    await searchBoost.gotoDetails('rules', testData.priorityExactRule);

    await test.step('shows what the rule matches and what it applies to', async () => {
      await expect(page.testSubj.locator('searchBoostSetting-matches')).toContainText('1');
      await expect(page.testSubj.locator('searchBoostSetting-appliesTo')).toContainText('0');
    });

    await test.step('names the rule that applies to the match instead', async () => {
      await expect(searchBoost.matchLink(testData.priorityIndex)).toBeVisible();
      await expect(searchBoost.matchesTable.getByTestId('searchBoostOutrankedByLink')).toHaveText(
        testData.priorityWildcardRule
      );
    });

    await test.step('filters the matches by outranked', async () => {
      // Nothing is applied, so that filter has nothing to show.
      await expect(page.testSubj.locator('searchBoostStatusFilter-applied')).toBeDisabled();
      await page.testSubj.locator('searchBoostStatusFilter-outranked').click();
      await expect(searchBoost.matchLink(testData.priorityIndex)).toBeVisible();
    });
  });

  test('marks the covered target in the rule flyout until the priority is raised', async ({
    browserAuth,
    page,
    pageObjects,
  }) => {
    const { searchBoost } = pageObjects;
    await browserAuth.loginWithCustomRole(SEARCH_BOOST_MANAGE_ROLE);
    await searchBoost.gotoTab('rules');
    await searchBoost.search(testData.namespace);
    await searchBoost
      .row(searchBoost.rulesTable, testData.priorityExactRule)
      .getByTestId('searchBoostEditRule')
      .click();

    const target = page.testSubj.locator(`searchBoostRuleTarget-${testData.priorityIndex}`);
    const outrankedBy = target.getByTestId('searchBoostRuleTargetOutrankedBy');
    const appliesToCount = page.testSubj.locator('searchBoostAppliesToCount');

    await test.step('names the rule that outranks the target', async () => {
      await expect(outrankedBy).toHaveText(testData.priorityWildcardRule);
      await expect(appliesToCount).toHaveText('0 indices');
    });

    await test.step('clears the mark when the priority goes above the other rule', async () => {
      await page.testSubj.locator('searchBoostRuleFlyoutPriority').fill('10');
      // The mark also clears while the change is simulated; the count waits for the answer.
      await expect(appliesToCount).toHaveText('1 index');
      await expect(outrankedBy).toBeHidden();
    });
  });
});

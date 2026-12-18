/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/ui';
import { MOCK_RULE_TEMPLATES, seedMockRuleTemplates } from '../../../common/mock_rule_templates';
import {
  openRulesListWithUnifiedRuleCreation,
  seedRuleForCreateRuleSearch,
  setUnifiedRuleCreationFlag,
  test,
  testData,
} from '../fixtures';

const { id: TEMPLATE_ID, attributes: TEMPLATE_ATTRIBUTES } = MOCK_RULE_TEMPLATES.nginxErrorRate;
const TEMPLATE_NAME = TEMPLATE_ATTRIBUTES.rule.metadata.name;
const CUSTOM_THRESHOLD_RULE_TYPE_ID = 'observability.rules.custom_threshold';

/*
 * Unified rule creation behind its feature flag: the search input of the create rule flyout lists
 * what the user can create from, grouped by section: Universal options, v2 templates and classic
 * rule types.
 */
test.describe('Create rule flyout - search sections', { tag: testData.UI_TAG }, () => {
  let ruleId: string;

  test.beforeAll(async ({ apiServices }) => {
    ruleId = await seedRuleForCreateRuleSearch(apiServices, 'scout-create-rule-search-sections');
    await seedMockRuleTemplates(apiServices.alertingV2.ruleTemplates, [
      MOCK_RULE_TEMPLATES.nginxErrorRate,
    ]);
  });

  test.beforeEach(async ({ apiServices, browserAuth, pageObjects }) => {
    await openRulesListWithUnifiedRuleCreation({ apiServices, browserAuth, pageObjects });
    await pageObjects.rulesList.createRuleButton.click();
    await expect(pageObjects.rulesList.createRuleSearchInput).toBeVisible();
  });

  test.afterEach(async ({ apiServices }) => {
    await setUnifiedRuleCreationFlag(apiServices, false);
  });

  test.afterAll(async ({ apiServices }) => {
    await apiServices.alertingV2.rules.delete(ruleId);
    await apiServices.alertingV2.ruleTemplates.delete(MOCK_RULE_TEMPLATES.nginxErrorRate.id);
  });

  test('lists the Universal options that match the search', async ({ pageObjects }) => {
    await pageObjects.rulesList.createRuleSearchInput.fill('threshold');

    await expect(
      pageObjects.rulesList.createRuleSearchItem('universal', 'threshold')
    ).toBeVisible();
  });

  test('lists the v2 templates that match the search', async ({ pageObjects }) => {
    await pageObjects.rulesList.createRuleSearchInput.fill('nginx');

    const template = pageObjects.rulesList.createRuleSearchItem('universal.templates', TEMPLATE_ID);
    await expect(template).toBeVisible();
    await expect(template).toContainText(TEMPLATE_NAME);
  });

  test('lists the classic rule types that match the search', async ({ pageObjects }) => {
    await pageObjects.rulesList.createRuleSearchInput.fill('threshol');

    const customThreshold = pageObjects.rulesList.createRuleSearchItem(
      'classic',
      CUSTOM_THRESHOLD_RULE_TYPE_ID
    );
    await expect(customThreshold).toBeVisible();
    await expect(customThreshold).toContainText('Custom threshold');
  });

  test('lists the matches of several sections together', async ({ pageObjects }) => {
    await pageObjects.rulesList.createRuleSearchInput.fill('threshold');

    await expect(
      pageObjects.rulesList.createRuleSearchItem('universal', 'threshold')
    ).toBeVisible();
    await expect(
      pageObjects.rulesList.createRuleSearchItem('classic', CUSTOM_THRESHOLD_RULE_TYPE_ID)
    ).toBeVisible();
  });

  test('does not list the results of sections without matches', async ({ pageObjects }) => {
    await pageObjects.rulesList.createRuleSearchInput.fill('nginx');

    await expect(
      pageObjects.rulesList.createRuleSearchItem('universal.templates', TEMPLATE_ID)
    ).toBeVisible();
    await expect(pageObjects.rulesList.createRuleSearchItem('universal', 'threshold')).toBeHidden();
    await expect(
      pageObjects.rulesList.createRuleSearchItem('classic', CUSTOM_THRESHOLD_RULE_TYPE_ID)
    ).toBeHidden();
  });

  test('opens the threshold builder for the selected Universal option', async ({ pageObjects }) => {
    await pageObjects.rulesList.createRuleSearchInput.fill('threshold');

    await pageObjects.rulesList.createRuleSearchItem('universal', 'threshold').click();

    await expect(pageObjects.composeDiscover.flyout).toBeVisible();
    await expect(pageObjects.thresholdBuilder.addStatButton).toBeVisible();
    // Stacked on the options flyout, so going back returns to the picker.
    await expect(pageObjects.rulesList.createOptionsFlyout).toBeVisible();
  });

  test('opens the ES|QL rule form for the selected Universal option', async ({ pageObjects }) => {
    await pageObjects.rulesList.createRuleSearchInput.fill('esql');

    await pageObjects.rulesList.createRuleSearchItem('universal', 'esql').click();

    await expect(pageObjects.composeDiscover.flyout).toBeVisible();
    await expect(pageObjects.thresholdBuilder.addStatButton).toBeHidden();
    await expect(pageObjects.rulesList.createOptionsFlyout).toBeVisible();
  });

  test('opens the create from template flyout for the selected template', async ({
    pageObjects,
  }) => {
    await pageObjects.rulesList.createRuleSearchInput.fill('nginx');

    await pageObjects.rulesList.createRuleSearchItem('universal.templates', TEMPLATE_ID).click();

    await expect(pageObjects.composeDiscover.flyout).toBeVisible();
    // Stacked on the options flyout, so going back returns to the picker.
    await expect(pageObjects.rulesList.createOptionsFlyout).toBeVisible();
  });

  test('opens the classic create rule page for the selected rule type', async ({
    page,
    pageObjects,
  }) => {
    await pageObjects.rulesList.createRuleSearchInput.fill('custom threshold');

    await pageObjects.rulesList
      .createRuleSearchItem('classic', CUSTOM_THRESHOLD_RULE_TYPE_ID)
      .click();

    await expect(pageObjects.rulesList.createOptionsFlyout).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/create/${CUSTOM_THRESHOLD_RULE_TYPE_ID}`));
  });
});

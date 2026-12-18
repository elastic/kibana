/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { triggersActionsRoute } from '@kbn/rule-data-utils';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { CLASSIC_RULES_LIST_URL_RE, CONNECTORS_ROLE, makeEsQueryRule, test } from '../fixtures';

test.describe('Legacy Rules redirects', { tag: tags.stateful.classic }, () => {
  let createdRuleId: string | undefined;

  test.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginWithCustomRole(CONNECTORS_ROLE);
  });

  test.afterEach(async ({ apiServices }) => {
    if (createdRuleId) {
      await apiServices.alerting.rules.delete(createdRuleId);
      createdRuleId = undefined;
    }
  });

  test('redirects /app/rules to the Stack Management rules list', async ({ page, pageObjects }) => {
    await page.gotoApp('rules');

    await expect(page).toHaveURL(CLASSIC_RULES_LIST_URL_RE);
    await expect(pageObjects.classicRulesPage.pageTitle).toHaveText('Rules');
  });

  test('preserves the rule details path when redirecting from /app/rules', async ({
    apiServices,
    page,
    pageObjects,
  }) => {
    const rule = { ...makeEsQueryRule('scout-legacy-redirect'), enabled: false };
    const response = await apiServices.alerting.rules.create(rule);
    const ruleId: string = response.data.id;
    createdRuleId = ruleId;

    await page.gotoApp(`rules/rule/${ruleId}`);

    await expect(page).toHaveURL((url) =>
      url.pathname.endsWith(`${triggersActionsRoute}/rule/${ruleId}`)
    );
    await expect(pageObjects.classicRulesPage.pageTitle).toHaveText(rule.name);
  });
});

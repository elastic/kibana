/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-search';
import { expect } from '@kbn/scout-search/ui';
import { spaceTest } from '../fixtures';

const A11Y_SELECTORS = ['.kbnAppWrapper'];

spaceTest.describe('Search pages accessibility', { tag: [...tags.stateful.classic] }, () => {
  spaceTest.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginAsAdmin();
  });

  spaceTest('indices list has no a11y violations', async ({ page }) => {
    await page.gotoApp('elasticsearch/index_management/indices', {
      readyWhen: page.testSubj.locator('createIndexButton'),
    });

    const { violations } = await page.checkA11y({ include: A11Y_SELECTORS });
    expect(violations).toStrictEqual([]);
  });

  spaceTest('synonyms empty prompt has no a11y violations', async ({ page }) => {
    await page.gotoApp('elasticsearch/synonyms', {
      readyWhen: page.testSubj.locator('searchSynonymsEmptyPromptFooterLink'),
    });

    const { violations } = await page.checkA11y({ include: A11Y_SELECTORS });
    expect(violations).toStrictEqual([]);
  });

  spaceTest('query rules empty prompt has no a11y violations', async ({ page }) => {
    await page.gotoApp('elasticsearch/query_rules', {
      readyWhen: page.testSubj.locator('searchQueryRulesEmptyPromptFooterLink'),
    });

    const { violations } = await page.checkA11y({ include: A11Y_SELECTORS });
    expect(violations).toStrictEqual([]);
  });
});

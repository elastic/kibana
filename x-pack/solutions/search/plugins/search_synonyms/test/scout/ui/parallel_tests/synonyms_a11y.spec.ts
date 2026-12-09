/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest, tags } from '@kbn/scout-search';
import { expect } from '@kbn/scout-search/ui';

spaceTest.describe('Search synonyms accessibility', { tag: [...tags.stateful.classic] }, () => {
  spaceTest.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginAsAdmin();
  });

  spaceTest('synonyms empty prompt has no a11y violations', async ({ page }) => {
    await page.gotoApp('elasticsearch/synonyms', {
      readyWhen: page.testSubj.locator('searchSynonymsEmptyPromptFooterLink'),
    });

    const { violations } = await page.checkA11y({ include: ['.kbnAppWrapper'] });
    expect(violations).toStrictEqual([]);
  });
});

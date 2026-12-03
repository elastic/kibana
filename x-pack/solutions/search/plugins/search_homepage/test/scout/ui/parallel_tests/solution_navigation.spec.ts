/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-search';
import { expect } from '@kbn/scout-search/ui';
import { spaceTest } from '../fixtures';

spaceTest.describe('Search solution navigation', { tag: [...tags.stateful.classic] }, () => {
  spaceTest.beforeAll(async ({ scoutSpace }) => {
    await scoutSpace.setSolutionView('es');
  });

  spaceTest.beforeEach(async ({ page, browserAuth }) => {
    await browserAuth.loginAsAdmin();
    await page.addInitScript(() => {
      window.localStorage.setItem('gettingStartedVisited', 'true');
    });
  });

  spaceTest('stack management footer item opens its panel', async ({ page, pageObjects }) => {
    await pageObjects.homepage.goto();

    await page.testSubj.click('~nav-item-id-stack_management');

    await expect(page.testSubj.locator('~kbnChromeNav-sidePanel_stack_management')).toBeVisible();
    await expect(
      page.testSubj.locator('~nav-item-id-stack_management & ~nav-item-isActive')
    ).toBeVisible();
  });

  spaceTest('header logo navigates to the Search homepage', async ({ page, pageObjects }) => {
    const { chrome, homepage } = pageObjects;
    await page.gotoApp('discover');
    await chrome.primaryNavigation.waitFor({ state: 'visible' });

    await chrome.clickLogo();

    await expect(homepage.container).toBeVisible();
    await expect(
      page.testSubj.locator('~nav-item-deepLinkId-searchHomepage & ~nav-item-isActive')
    ).toBeVisible();
  });

  spaceTest(
    'legacy management landing page opens the Stack Management panel',
    async ({ page, pageObjects }) => {
      await page.gotoApp('management');
      await pageObjects.chrome.primaryNavigation.waitFor({ state: 'visible' });

      await expect(page.testSubj.locator('managementHomeSolution')).toBeVisible();
      await expect(page.testSubj.locator('~kbnChromeNav-sidePanel_stack_management')).toBeVisible();
    }
  );
});

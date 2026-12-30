/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getPlaywrightTagsFor, type KibanaUrl, type ScoutPage } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/ui';
import { OBSERVABILITY_NIGHTSHIFT_SET_UP } from '@kbn/management-settings-ids';
import { NIGHTSHIFT_ENABLED_FLAG } from '@kbn/nightshift-shared';
import { test } from '../fixtures';

/** The Observability nav's Overview item, by the deep link it has on both architectures. */
const OVERVIEW_DEEP_LINK_ID = 'observability-overview';
/**
 * The browser user's nav state the feature writes. Cleared before the test, so it starts from
 * scratch, and after it, so later suites on the same server get the default nav for this user.
 */
const NAV_USER_STORAGE_KEYS = ['navigation:autoHidden', 'navigation:customization'];

/** Stored per user, so cleared as the browser user rather than through kbnClient. */
const clearNavUserStorage = async (page: ScoutPage, kbnUrl: KibanaUrl) => {
  for (const key of NAV_USER_STORAGE_KEYS) {
    const response = await page.request.delete(kbnUrl.get(`/internal/user_storage/${key}`), {
      headers: { 'kbn-xsrf': 'scout', 'x-elastic-internal-origin': 'Kibana' },
    });
    // A leftover entry would stop the hide, which then shows up only as the toast timing out.
    expect(response.ok()).toBe(true);
  }
};
/** The nav updates after the page loads, once Nightshift's availability check returns. */
const NAV_UPDATE_TIMEOUT = 60_000;

// Local only: the feature flag can only be overridden where dynamic config overrides are allowed.
test.describe(
  'Nightshift moves Overview under More',
  {
    tag: [
      ...getPlaywrightTagsFor('stateful', 'classic', 'local'),
      ...getPlaywrightTagsFor('serverless', 'observability_complete', 'local'),
    ],
  },
  () => {
    test.beforeAll(async ({ apiServices, config }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': { [NIGHTSHIFT_ENABLED_FLAG]: true },
      });
      // Only a solution nav can be customized; Scout's stateful default space uses the classic one.
      if (!config.serverless) {
        await apiServices.spaces.setSolutionView({ id: 'default', solution: 'oblt' });
      }
    });

    test.beforeEach(async ({ browserAuth, kbnUrl, page }) => {
      await browserAuth.loginAsViewer();
      await clearNavUserStorage(page, kbnUrl);
    });

    test.afterEach(async ({ kbnUrl, page }) => {
      await clearNavUserStorage(page, kbnUrl);
    });

    test.afterAll(async ({ apiServices, config, kbnClient }) => {
      await kbnClient.uiSettings.unset(OBSERVABILITY_NIGHTSHIFT_SET_UP);
      if (!config.serverless) {
        await apiServices.spaces.resetViewToClassic('default');
      }
      await apiServices.core.settings({
        'feature_flags.overrides': { [NIGHTSHIFT_ENABLED_FLAG]: null },
      });
    });

    test('once Nightshift is set up, with a toast leading to Customize navigation', async ({
      kbnClient,
      page,
      pageObjects,
    }) => {
      const { observabilityNavigation: nav } = pageObjects;
      const toast = page.testSubj.locator('nightshiftOverviewHiddenToast');

      await test.step('set up: Overview moves under More, and a toast says how to bring it back', async () => {
        await kbnClient.uiSettings.update({ [OBSERVABILITY_NIGHTSHIFT_SET_UP]: true });
        await nav.gotoLanding();
        await nav.waitForLoad();

        await expect(toast).toBeVisible({ timeout: NAV_UPDATE_TIMEOUT });
        await expect(nav.navItemInPrimaryByDeepLinkId(OVERVIEW_DEEP_LINK_ID)).toHaveCount(0);
        await nav.openMoreMenu();
        await expect(nav.navItemInMoreByDeepLinkId(OVERVIEW_DEEP_LINK_ID)).toBeVisible();
        await page.keyboard.press('Escape');
      });

      await test.step('the toast opens Customize navigation', async () => {
        await page.testSubj.click('nightshiftOverviewHiddenToastCustomizeButton');
        await expect(page.testSubj.locator('customizeNavigationModal')).toBeVisible();
        await expect(toast).toBeHidden();
        await page.keyboard.press('Escape');
      });
    });
  }
);

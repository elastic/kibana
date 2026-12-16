/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-oblt/ui';
import { test } from '../fixtures';
import {
  SUMMARIES_TIME_RANGE,
  SUMMARIES_VIEWS_APP,
  SUMMARIES_VIEWS_CART_LOADS,
  SUMMARIES_VIEWS_CHECKOUT_LOADS,
  SUMMARIES_VIEWS_SCREEN,
} from '../../common/fixtures/mobile_data';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';

test.describe('Digital Experience mobile views', { tag: DIGITAL_EXPERIENCE_TAGS }, () => {
  test.beforeAll(async ({ apiServices }) => {
    await apiServices.core.settings(FLAG_ON_OVERRIDE);
  });

  test.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginAsViewer();
  });

  test.afterAll(async ({ apiServices }) => {
    await apiServices.core.settings(FLAG_RESET_OVERRIDE);
  });

  test('ranks the screens, filters the Overview to one, and keeps the filter in the URL', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    const usage = page.getByTestId('digitalExperienceMobileViewsByUsage');
    const errors = page.getByTestId('digitalExperienceMobileViewsByErrors');
    const slowest = page.getByTestId('digitalExperienceMobileViewsSlowest');
    const crashes = page.getByTestId('digitalExperienceMobileViewsCrashes');
    const sessionsKpi = page.getByTestId('digitalExperienceMobileKpiSessions');
    const screenPill = page.getByTestId('digitalExperienceMobileToolbarPill-screen');

    await test.step('lists the screens in the four tables', async () => {
      await digitalExperience.gotoApplication(SUMMARIES_VIEWS_APP, {
        ...SUMMARIES_TIME_RANGE,
        source: 'otel',
        applicationType: 'mobile',
      });

      await expect(usage.getByText(SUMMARIES_VIEWS_SCREEN)).toBeVisible();
      await expect(usage).toContainText(String(SUMMARIES_VIEWS_CHECKOUT_LOADS));
      await expect(usage.getByText('Cart')).toBeVisible();
      await expect(errors.getByText(SUMMARIES_VIEWS_SCREEN)).toBeVisible();
      await expect(crashes.getByText(SUMMARIES_VIEWS_SCREEN)).toBeVisible();
      // Cart has fewer loads than the minimum to be ranked as slow
      expect(SUMMARIES_VIEWS_CART_LOADS).toBeLessThan(20);
      await expect(slowest.getByText(SUMMARIES_VIEWS_SCREEN)).toBeVisible();
      await expect(slowest.getByText('Cart')).toBeHidden();
    });

    await test.step('plots the rendering charts in Performance', async () => {
      await expect(page.getByTestId('digitalExperienceMobileFrozenVisitsChart')).toBeVisible();
      await expect(page.getByTestId('digitalExperienceMobileSlowFramesChart')).toBeVisible();
    });

    await test.step('narrows the Overview to the screen of a clicked row', async () => {
      await expect(sessionsKpi).toContainText('2');

      await usage.getByText(SUMMARIES_VIEWS_SCREEN).click();

      await expect(page).toHaveURL(new RegExp(`screen=${SUMMARIES_VIEWS_SCREEN}`));
      await expect(screenPill).toHaveText(`Sessions that showed: ${SUMMARIES_VIEWS_SCREEN}`);
      await expect(sessionsKpi).toContainText('1');
      await expect(sessionsKpi).not.toContainText('2');
    });

    await test.step('keeps the filter across a reload', async () => {
      await page.reload();

      await expect(screenPill).toBeVisible();
      await expect(sessionsKpi).toContainText('1');
    });

    await test.step("says the Crashes tab isn't filtered by screen", async () => {
      await page.getByRole('tab', { name: 'Crashes' }).click();

      await expect(
        page.getByTestId('digitalExperienceMobileCrashesNotFilteredByScreen')
      ).toBeVisible();
      await page.getByRole('tab', { name: 'Overview' }).click();
    });

    await test.step('clears the filter from its pill', async () => {
      await screenPill
        .getByRole('button', { name: `Remove Sessions that showed: ${SUMMARIES_VIEWS_SCREEN}` })
        .click();

      await expect(screenPill).toBeHidden();
      await expect(page).not.toHaveURL(/screen=/);
      await expect(sessionsKpi).toContainText('2');
    });
  });
});

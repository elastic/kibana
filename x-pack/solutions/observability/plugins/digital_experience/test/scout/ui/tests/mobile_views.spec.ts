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
  SUMMARIES_VIEWS_CHECKOUT_LOADS,
  SUMMARIES_VIEWS_SCREEN,
} from '../../common/fixtures/mobile_data';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';

const include = (...values: string[]) => values.map((value) => ({ value, exclude: false }));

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

  test('ranks the screens, sorts them, and filters the application to a clicked one', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    const usage = page.getByTestId('digitalExperienceMobileViewsByUsage');
    const errors = page.getByTestId('digitalExperienceMobileViewsByErrors');
    const slowest = page.getByTestId('digitalExperienceMobileViewsSlowest');
    const crashes = page.getByTestId('digitalExperienceMobileViewsCrashes');
    const sessionsKpi = digitalExperience.mobileKpiValue('Sessions');
    const screenPill = digitalExperience.mobilePill('screen');
    const crashGroup = digitalExperience.mobileCrashGroupLinks.filter({
      hasText: 'java.lang.IllegalStateException',
    });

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
      await expect(slowest.getByText(SUMMARIES_VIEWS_SCREEN)).toBeVisible();
      await expect(slowest.getByText('Cart')).toBeHidden();
    });

    await test.step('sorts a table by a column', async () => {
      // The screen links, not the cells, whose text has EUI's hidden copy marker
      const screens = usage.getByTestId('digitalExperienceMobileViewRow');
      await expect(screens).toHaveText([SUMMARIES_VIEWS_SCREEN, 'Cart']);

      await usage.getByRole('columnheader', { name: 'Loads' }).getByRole('button').click();

      await expect(screens).toHaveText(['Cart', SUMMARIES_VIEWS_SCREEN]);
    });

    await test.step('plots the rendering charts in Performance', async () => {
      await expect(page.getByTestId('digitalExperienceMobileFrozenVisitsChart')).toBeVisible();
      await expect(page.getByTestId('digitalExperienceMobileSlowFramesChart')).toBeVisible();
    });

    await test.step('filters by the screen of a clicked row', async () => {
      await expect(sessionsKpi).toHaveText('2');

      await usage.getByRole('button', { name: `Filter by ${SUMMARIES_VIEWS_SCREEN}` }).click();

      await expect
        .poll(() => digitalExperience.mobileFiltersInUrl())
        .toStrictEqual({ screen: include(SUMMARIES_VIEWS_SCREEN) });
      await expect(screenPill).toContainText(`Screen: ${SUMMARIES_VIEWS_SCREEN}`);
      await expect(sessionsKpi).toHaveText('1');
    });

    await test.step('keeps the filter across a reload', async () => {
      await page.reload();

      await expect(screenPill).toBeVisible();
      await expect(sessionsKpi).toHaveText('1');
    });

    await test.step('keeps the crashes on the screen in the Crashes tab', async () => {
      await digitalExperience.mobileCrashesTab.click();

      await expect(crashGroup).toBeVisible();
    });

    await test.step('clears the filter', async () => {
      await digitalExperience.mobileClearFilters.click();

      await expect(screenPill).toBeHidden();
      await expect(page).not.toHaveURL(/mobileFilters=/);
    });

    await test.step('leaves out the crashes on other screens', async () => {
      await page.getByRole('tab', { name: 'Overview' }).click();
      await usage.getByRole('button', { name: 'Filter by Cart' }).click();
      await expect(sessionsKpi).toHaveText('1');

      await digitalExperience.mobileCrashesTab.click();

      // The loaded empty list, not the loading one, which has no links either
      await expect(digitalExperience.mobileCrashesEmpty).toBeVisible();
      await expect(digitalExperience.mobileCrashGroupLinks).toHaveCount(0);
    });
  });
});

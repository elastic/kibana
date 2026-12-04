/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-oblt/ui';
import { test, testData } from '../fixtures';
import { BUSY_RELEASE, MOBILE_APPS } from '../../common/fixtures/mobile_data';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';

const { TIME_RANGE } = testData;

test.describe('Digital Experience mobile applications', { tag: DIGITAL_EXPERIENCE_TAGS }, () => {
  test.beforeAll(async ({ apiServices }) => {
    await apiServices.core.settings(FLAG_ON_OVERRIDE);
  });

  test.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginAsViewer();
  });

  test.afterAll(async ({ apiServices }) => {
    await apiServices.core.settings(FLAG_RESET_OVERRIDE);
  });

  test('lists the mobile applications and opens the page of one', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await test.step('lists a row per application on the Mobile tab, with its platforms', async () => {
      // Picks the Web tab, whose tabs show even without web rows: EDOT Browser rows come from
      // sessions, which are never built for this range, and serverless has no Classic RUM data.
      await digitalExperience.gotoApplications({ ...TIME_RANGE, applicationType: 'web' });
      await digitalExperience.mobileTab.click();
      await expect(page).toHaveURL(/applicationType=mobile/);

      await expect(digitalExperience.mobileApplicationsTable.locator).toBeVisible();
      await expect(digitalExperience.applicationsTable.rows).toHaveCount(0);
      const row = digitalExperience.mobileApplicationRow(MOBILE_APPS.reactNative);
      await expect(row).toHaveCount(1);
      await expect(row.getByTestId('digitalExperiencePlatformBadge')).toHaveText([
        'Android',
        'iOS',
      ]);
    });

    await test.step('has no accessibility violations on the Mobile tab', async () => {
      const { violations } = await page.checkA11y({ include: ['main'] });
      expect(violations).toHaveLength(0);
    });

    await test.step('narrows the rows to the platform picked in the Platform filter', async () => {
      const androidOnly = digitalExperience.mobileApplicationLink(MOBILE_APPS.android);
      await expect(androidOnly).toBeVisible();

      await digitalExperience.selectPlatform('iOS');

      await expect(page).toHaveURL(/platformFilter=ios/);
      await expect(digitalExperience.mobileApplicationLink(MOBILE_APPS.reactNative)).toBeVisible();
      await expect(androidOnly).toBeHidden();
    });

    await test.step('opens the mobile page, which keeps its EDOT source and type on reload', async () => {
      await digitalExperience.mobileApplicationLink(MOBILE_APPS.reactNative).click();

      await expect(page).toHaveURL(/applicationType=mobile/);
      await expect(page).toHaveURL(/source=otel/);
      await expect(digitalExperience.mobileKpis).toBeVisible();
      await page.reload();
      await expect(page).toHaveURL(/applicationType=mobile/);
      await expect(digitalExperience.mobileKpis).toBeVisible();
    });

    await test.step('shows the KPIs of every platform', async () => {
      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText('4');
      await expect(digitalExperience.mobileKpiValue('Users')).toHaveText('3');
      await expect(digitalExperience.mobileKpiValue('CrashRate')).toHaveText(/^\d+\.\d{2}%$/);
      await expect(digitalExperience.mobileKpiValue('CrashFreeSessions')).toHaveText(
        /^\d+\.\d{2}%$/
      );
      await expect(digitalExperience.mobileKpiValue('CrashFreeUsers')).toHaveText(/^\d+\.\d{2}%$/);
      await expect(digitalExperience.mobilePagePlatforms).toHaveText(['Android', 'iOS']);
    });

    await test.step('has no accessibility violations on the mobile page', async () => {
      const { violations } = await page.checkA11y({ include: ['main'] });
      expect(violations).toHaveLength(0);
    });

    await test.step('narrows the KPIs to an OS, kept in the URL and shown as a pill', async () => {
      await digitalExperience.selectMobileOs('iPadOS');
      await expect(page).toHaveURL(/mobileFilters=/);
      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText('1');
      await expect(digitalExperience.mobilePill('os')).toHaveText(/OS: iPadOS/);
    });

    await test.step('compares to the previous period only with Compare on, kept across a reload', async () => {
      await expect(digitalExperience.mobileKpiChange('Sessions')).toBeHidden();

      await digitalExperience.toggleMobileCompare();
      await expect(page).toHaveURL(/compare=true/);
      await expect(digitalExperience.mobileKpiPrevious('Sessions')).toBeVisible();

      await page.reload();
      await expect(digitalExperience.mobileKpiPrevious('Sessions')).toBeVisible();

      await digitalExperience.toggleMobileCompare();
      await expect(page).not.toHaveURL(/compare=/);
      await expect(digitalExperience.mobileKpiPrevious('Sessions')).toBeHidden();
    });
  });

  test('shows the release health and app starts of an application with enough sessions, drawn', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await digitalExperience.gotoApplication(MOBILE_APPS.busyAndroid, {
      ...TIME_RANGE,
      source: 'otel',
      applicationType: 'mobile',
    });

    await test.step('lists the release in the table, with its error rate', async () => {
      await expect(digitalExperience.mobileReleaseHealth).toBeVisible();
      await expect(
        digitalExperience.mobileReleaseTable.getByText(BUSY_RELEASE, { exact: true })
      ).toBeVisible();
    });

    await test.step('draws all three release charts and the stability crash rate chart', async () => {
      for (const chart of [
        digitalExperience.mobileReleaseCrashRateChart,
        digitalExperience.mobileReleaseErrorRateChart,
        digitalExperience.mobileReleaseAdoptionChart,
      ]) {
        await expect(digitalExperience.mobileChartSeries(chart, BUSY_RELEASE)).toBeVisible();
      }
      await expect(digitalExperience.mobileStability).toBeVisible();
      await expect(
        digitalExperience.mobileChartSeries(digitalExperience.mobileCrashRateChart, 'Crash rate')
      ).toBeVisible();
    });

    await test.step('shows the average cold and warm start, in the tiles and the table', async () => {
      // The values themselves are the API specs' and the unit tests' concern
      for (const kpi of ['ColdStart', 'WarmStart'] as const) {
        await expect(digitalExperience.mobileKpiValue(kpi)).toHaveText(/\d/);
      }
      await expect(
        digitalExperience.mobileReleaseTable.getByTestId('digitalExperienceMobileReleaseColdStart')
      ).toHaveText(/\d/);
    });

    await test.step('draws the cold and warm starts over time in the Performance section', async () => {
      await expect(digitalExperience.mobilePerformance).toBeVisible();
      // The series in the legend: the chart drew its line, not an empty frame
      for (const [chart, series] of [
        [digitalExperience.mobileColdStartChart, 'Avg. cold start'],
        [digitalExperience.mobileWarmStartChart, 'Avg. warm start'],
      ] as const) {
        await expect(digitalExperience.mobileChartSeries(chart, series)).toBeVisible();
      }
    });

    await test.step('has no accessibility violations with the charts drawn', async () => {
      const { violations } = await page.checkA11y({ include: ['main'] });
      expect(violations).toHaveLength(0);
    });
  });

  test('draws the ANRs and hangs over time in the Stability section', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await digitalExperience.gotoApplication(MOBILE_APPS.freezesMobile, {
      ...TIME_RANGE,
      source: 'otel',
      applicationType: 'mobile',
    });

    await test.step('draws the ANRs and hangs over time', async () => {
      await expect(digitalExperience.mobileStability).toBeVisible();
      // The series in each chart's legend: it drew its bars, not an empty frame
      for (const [chart, series] of [
        [digitalExperience.mobileAnrsChart, 'ANRs (Android)'],
        [digitalExperience.mobileHangsChart, 'Hangs (iOS)'],
      ] as const) {
        await expect(digitalExperience.mobileChartSeries(chart, series)).toBeVisible();
      }
    });

    await test.step('shows the ANR rate, the hang shares and the hang durations', async () => {
      // Three Android users and two iOS users and sessions, below the users and sessions a rate needs
      for (const tile of [
        digitalExperience.mobileAnrRate,
        digitalExperience.mobileHangUserRate,
        digitalExperience.mobileHangSessionRate,
      ]) {
        await expect(tile).toContainText('Not enough data');
      }
      await expect(digitalExperience.mobileHangDurationsChart).toBeVisible();
      await expect(digitalExperience.mobileHangDurationsChart).not.toContainText(
        'No hangs with a duration'
      );
    });

    await test.step('has no accessibility violations with the freeze rates drawn', async () => {
      const { violations } = await page.checkA11y({ include: ['main'] });
      expect(violations).toHaveLength(0);
    });
  });

  test('filters the page by releases from its table and picker, as pills kept on reload', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await digitalExperience.gotoApplication(MOBILE_APPS.android, {
      ...TIME_RANGE,
      source: 'otel',
      applicationType: 'mobile',
    });
    await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText('3');

    await test.step('narrows the URL and the data to a release from the table', async () => {
      await digitalExperience.mobileReleaseFilter('2.9.0').click();
      await expect(page).toHaveURL(/mobileFilters=/);
      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText('2');
      await expect(digitalExperience.mobileReleaseFilterRemove('2.9.0')).toBeVisible();
      await expect(digitalExperience.mobilePill('release')).toHaveText(/Release: 2\.9\.0/);
    });

    await test.step('adds a second release from the picker, both in the table and the pill', async () => {
      await digitalExperience.mobileReleaseFilterPicker.click();
      await digitalExperience.mobileFilterOption('Release', '2.10.0').click();
      await page.keyboard.press('Escape');

      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText('3');
      await expect(digitalExperience.mobileReleaseFilterRemove('2.9.0')).toBeVisible();
      await expect(digitalExperience.mobileReleaseFilterRemove('2.10.0')).toBeVisible();
      await expect(digitalExperience.mobilePill('release')).toHaveText(/2\.9\.0, 2\.10\.0/);
    });

    await test.step('keeps both releases on reload', async () => {
      await page.reload();
      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText('3');
      await expect(digitalExperience.mobilePill('release')).toHaveText(/2\.9\.0, 2\.10\.0/);
    });

    await test.step('takes one release off from its pill in the table', async () => {
      await digitalExperience.mobileReleaseFilterRemove('2.9.0').click();
      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText('1');
      await expect(digitalExperience.mobilePill('release')).toHaveText(/Release: 2\.10\.0/);
    });

    await test.step('clears the filters from below the toolbar', async () => {
      await digitalExperience.mobileClearFilters.click();
      await expect(page).not.toHaveURL(/mobileFilters=/);
      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText('3');
      await expect(digitalExperience.mobilePill('release')).toBeHidden();
    });
  });

  test('moves the OS and release of an older link into the filters', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await digitalExperience.gotoApplication(MOBILE_APPS.reactNative, {
      ...TIME_RANGE,
      source: 'otel',
      applicationType: 'mobile',
      osName: 'Android',
      release: '1.0.0',
    });

    await expect(page).toHaveURL(/mobileFilters=/);
    await expect(page).not.toHaveURL(/osName=|[?&]release=/);
    await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText('2');
    await expect(digitalExperience.mobilePill('os')).toHaveText(/OS: Android/);
    await expect(digitalExperience.mobilePill('release')).toHaveText(/Release: 1\.0\.0/);
  });
});

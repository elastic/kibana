/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-oblt/ui';
import {
  MOBILE_SESSIONS_VERSION,
  SESSIONS_DEFAULT_RETENTION_DAYS,
  SESSIONS_VERSION,
  type SessionsStatus,
  type SessionsStatusResponse,
} from '../../../../common/sessions';
import { test } from '../fixtures';
import {
  MOBILE_NETWORK_APPS,
  MOBILE_NETWORK_EXPECTED,
  MOBILE_NETWORK_HOST,
  SUMMARIES_APP,
  SUMMARIES_BUSY_APP,
  SUMMARIES_BUSY_RELEASE,
  SUMMARIES_EXPECTED,
  SUMMARIES_FILTERS_APP,
  SUMMARIES_FILTERS_RELEASE,
  SUMMARIES_TIME_RANGE,
} from '../../common/fixtures/mobile_data';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';

const include = (...values: string[]) => values.map((value) => ({ value, exclude: false }));

/** What a user who can't set sessions up is told: they aren't set up, and nothing will do it. */
const NOT_SET_UP: SessionsStatus = {
  installed: false,
  disabled: false,
  health: 'missing',
  installedVersion: null,
  currentVersion: SESSIONS_VERSION,
  rebuilding: false,
  apiKeyInvalid: false,
  lagSeconds: null,
  summarizedUntil: null,
  lastRunAt: null,
  lastSuccessAt: null,
  lastWriteAt: null,
  lastError: null,
  retentionError: null,
  enabledBy: null,
  retentionDays: SESSIONS_DEFAULT_RETENTION_DAYS,
  canEnable: false,
  autoEnable: false,
  canManage: false,
  setUpBlocker: null,
};

// Answered without the server, which the suite has set the summaries up on, so the page's status
// does not depend on how fast that answers.
const NOT_SET_UP_STATUS: SessionsStatusResponse = {
  ...NOT_SET_UP,
  mobile: { ...NOT_SET_UP, currentVersion: MOBILE_SESSIONS_VERSION },
};

/** A range whose previous period is always older than the summaries, so it has no comparison. */
const NO_COMPARISON_TIME_RANGE = { rangeFrom: 'now-20d', rangeTo: 'now' };

/** The layout the mobile Overview tests run at. */
const WIDE_VIEWPORT = { width: 1800, height: 900 };

/** The mobile Overview of the application that the summaries hold sessions for. */
const MOBILE_OVERVIEW_QUERY = {
  ...SUMMARIES_TIME_RANGE,
  source: 'otel',
  applicationType: 'mobile',
};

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
      await digitalExperience.gotoApplications({ ...SUMMARIES_TIME_RANGE, applicationType: 'web' });
      await digitalExperience.mobileTab.click();
      await expect(page).toHaveURL(/applicationType=mobile/);

      await expect(digitalExperience.mobileApplicationsTable.locator).toBeVisible();
      await expect(digitalExperience.applicationsTable.rows).toHaveCount(0);
      const row = digitalExperience.mobileApplicationRow(SUMMARIES_APP);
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
      const androidOnly = digitalExperience.mobileApplicationLink(SUMMARIES_BUSY_APP);
      await expect(androidOnly).toBeVisible();

      await digitalExperience.selectPlatform('iOS');

      await expect(page).toHaveURL(/platformFilter=ios/);
      await expect(digitalExperience.mobileApplicationLink(SUMMARIES_APP)).toBeVisible();
      await expect(androidOnly).toBeHidden();
    });

    await test.step('opens the mobile page, which keeps its EDOT source and type on reload', async () => {
      await page.setViewportSize(WIDE_VIEWPORT);
      await digitalExperience.mobileApplicationLink(SUMMARIES_APP).click();

      await expect(page).toHaveURL(/applicationType=mobile/);
      await expect(page).toHaveURL(/source=otel/);
      await expect(digitalExperience.mobileKpis).toBeVisible();
      await page.reload();
      await expect(page).toHaveURL(/applicationType=mobile/);
      await expect(digitalExperience.mobileKpis).toBeVisible();
    });
  });

  test('shows the KPIs of every platform on the mobile page', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await page.setViewportSize(WIDE_VIEWPORT);
    await digitalExperience.gotoApplication(SUMMARIES_APP, MOBILE_OVERVIEW_QUERY);
    await digitalExperience.waitForMobileKpisLoaded();

    await test.step('shows the KPIs of every platform', async () => {
      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText(
        String(SUMMARIES_EXPECTED.sessions)
      );
      await expect(digitalExperience.mobileKpiValue('Users')).toHaveText(
        String(SUMMARIES_EXPECTED.users)
      );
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
  });

  test('applies and excludes an OS from the quick filter, and removes it from its pill', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await page.setViewportSize(WIDE_VIEWPORT);
    await digitalExperience.gotoApplication(SUMMARIES_APP, MOBILE_OVERVIEW_QUERY);
    await digitalExperience.waitForMobileKpisLoaded();

    await test.step('applies the OS immediately while the quick filter is open', async () => {
      await digitalExperience.mobileFilter('os').click();
      await digitalExperience.mobileFilterOption('os', 'iOS').click();
      await expect
        .poll(() => digitalExperience.mobileFiltersInUrl())
        .toStrictEqual({
          os: include('iOS'),
        });
      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText('2');
      await expect(digitalExperience.mobileFilter('os')).toHaveText('OS: iOS');
      await expect(digitalExperience.mobilePill('os')).toContainText('OS: iOS');
    });

    await test.step('excludes the same OS instead, then removes its pill', async () => {
      await digitalExperience.mobileFilterExclude('os', 'iOS').click();
      await page.keyboard.press('Escape');
      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText('3');
      await expect
        .poll(() => digitalExperience.mobileFiltersInUrl())
        .toStrictEqual({
          os: [{ value: 'iOS', exclude: true }],
        });
      const excluded = digitalExperience.mobilePill('os', { exclude: true });
      await expect(excluded).toContainText('NOT OS: iOS');
      await excluded.getByRole('button', { name: 'Remove NOT OS: iOS' }).click();
      await expect(page).not.toHaveURL(/mobileFilters=/);
      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText(
        String(SUMMARIES_EXPECTED.sessions)
      );
    });
  });

  test('explains a missing comparison only with Compare on, kept across a reload', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await page.setViewportSize(WIDE_VIEWPORT);
    // Whether the summaries hold the last day's previous period depends on the weekday.
    await digitalExperience.gotoApplication(SUMMARIES_APP, {
      ...NO_COMPARISON_TIME_RANGE,
      source: 'otel',
      applicationType: 'mobile',
    });
    await digitalExperience.waitForMobileKpisLoaded();
    const noComparison = page.getByTestId('digitalExperienceMobileSummariesNoComparison');
    await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText(
      String(SUMMARIES_EXPECTED.sessions)
    );
    await expect(noComparison).toBeHidden();

    await digitalExperience.toggleMobileCompare();
    await expect(page).toHaveURL(/compare=true/);
    await expect(noComparison).toBeVisible();
    await expect(digitalExperience.mobileKpiChange('Sessions')).toBeHidden();

    await page.reload();
    await expect(noComparison).toBeVisible();

    await digitalExperience.toggleMobileCompare();
    await expect(page).not.toHaveURL(/compare=/);
    await expect(noComparison).toBeHidden();
  });

  test('shows the release health and app starts of an application with enough sessions, drawn', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await digitalExperience.gotoApplication(SUMMARIES_BUSY_APP, {
      ...SUMMARIES_TIME_RANGE,
      source: 'otel',
      applicationType: 'mobile',
    });

    await test.step('lists the release in the table, with its error rate', async () => {
      await expect(digitalExperience.mobileReleaseHealth).toBeVisible();
      await expect(
        digitalExperience.mobileReleaseTable.getByText(SUMMARIES_BUSY_RELEASE, { exact: true })
      ).toBeVisible();
    });

    await test.step('draws all three release charts and the stability crash rate chart', async () => {
      for (const chart of [
        digitalExperience.mobileReleaseCrashRateChart,
        digitalExperience.mobileReleaseErrorRateChart,
        digitalExperience.mobileReleaseAdoptionChart,
      ]) {
        await expect(
          digitalExperience.mobileChartSeries(chart, SUMMARIES_BUSY_RELEASE)
        ).toBeVisible();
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
    await digitalExperience.gotoApplication(SUMMARIES_APP, {
      ...SUMMARIES_TIME_RANGE,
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
      // Two Android users and two iOS users and sessions, below the users and sessions a rate needs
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

  test('explains a mobile page whose summaries are not set up', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await page.route('**/internal/digital_experience/sessions/status', (route) =>
      route.fulfill({ json: NOT_SET_UP_STATUS })
    );

    await digitalExperience.gotoApplication(SUMMARIES_APP, {
      ...SUMMARIES_TIME_RANGE,
      source: 'otel',
      applicationType: 'mobile',
    });

    await expect(page.getByTestId('digitalExperienceMobileSummariesNotSetUp')).toBeVisible();
  });

  test('filters the page by a release from its table, and takes the filter off', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await digitalExperience.gotoApplication(SUMMARIES_APP, MOBILE_OVERVIEW_QUERY);
    const allSessions = String(SUMMARIES_EXPECTED.sessions);
    await digitalExperience.waitForMobileKpisLoaded();
    await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText(allSessions);

    await test.step('narrows the URL and the data to the release', async () => {
      await digitalExperience.mobileReleaseFilter('2.0.0').click();
      await expect
        .poll(() => digitalExperience.mobileFiltersInUrl())
        .toStrictEqual({
          release: include('2.0.0'),
        });
      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText('3');
      await expect(digitalExperience.mobilePill('release')).toContainText('Release: 2.0.0');
      await expect(digitalExperience.mobileReleaseFilterRemove('2.0.0')).toBeVisible();
    });

    await test.step('takes the filter off from its pill', async () => {
      await digitalExperience.mobileReleaseFilterRemove('2.0.0').click();
      await expect(page).not.toHaveURL(/mobileFilters=/);
      await expect(digitalExperience.mobilePill('release')).toBeHidden();
      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText(allSessions);
      await expect(digitalExperience.mobileReleaseFilter('2.0.0')).toBeVisible();
    });
  });

  test('lists the Network tab and shows the normalized endpoints of an application', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await test.step('opens from the tab list', async () => {
      // The tab reads the request spans the global setup writes, an hour back.
      await digitalExperience.gotoApplication(MOBILE_NETWORK_APPS.ui, {
        ...SUMMARIES_TIME_RANGE,
        source: 'otel',
        applicationType: 'mobile',
      });
      await expect(digitalExperience.mobileNetworkTab).toBeVisible();

      await digitalExperience.mobileNetworkTab.click();

      await expect(page).toHaveURL(/\/network\?/);
      await expect(digitalExperience.mobileNetworkEndpoints).toBeVisible();
    });

    await test.step('shows a row per normalized endpoint, on its host', async () => {
      const { orders, search } = MOBILE_NETWORK_EXPECTED;
      const rows = digitalExperience.mobileNetworkEndpoints.getByRole('row');

      await expect(rows.filter({ hasText: search.endpoint })).toHaveCount(1);
      const ordersRow = rows.filter({ hasText: orders.endpoint });
      await expect(ordersRow).toHaveCount(1);
      await expect(ordersRow.getByTestId('digitalExperienceMobileNetworkHost')).toHaveText(
        MOBILE_NETWORK_HOST
      );
      // One 404 in the ten requests with an outcome.
      await expect(
        ordersRow.getByTestId('digitalExperienceMobileNetworkClientErrors')
      ).toContainText('10');
    });

    await test.step('lists the traces by request host, none with backend spans', async () => {
      const coverage = page.getByTestId('digitalExperienceMobileHostCoverage');

      await expect(coverage).toContainText('Traces with backend spans, by request host');
      const hostRow = coverage.getByRole('row').filter({ hasText: MOBILE_NETWORK_HOST });
      await expect(hostRow).toHaveCount(1);
      await expect(hostRow).toContainText('0%');
      // An app's host without backend spans says what to check, for an app.
      await expect(coverage).toContainText('Check that the app sends the trace context');
      await expect(coverage).not.toContainText('CORS');
    });

    await test.step("narrows the endpoints by the Network tab's own KQL query", async () => {
      const { orders, search } = MOBILE_NETWORK_EXPECTED;
      const rows = digitalExperience.mobileNetworkEndpoints.getByRole('row');

      const searchRequests = rows
        .filter({ hasText: search.endpoint })
        .getByTestId('digitalExperienceMobileNetworkRequests');
      await expect(searchRequests).toHaveText(String(search.count));

      await digitalExperience.submitOverviewKuery(`attributes.url.path : "${search.endpoint}"`);

      await expect(page).toHaveURL(/networkKuery=/);
      await expect(page).not.toHaveURL(/[?&]kuery=/);
      // Only iOS sends `url.path`, so the loaded result has its requests alone, and no orders.
      await expect(searchRequests).toHaveText(String(search.iosCount));
      await expect(rows.filter({ hasText: orders.endpoint })).toHaveCount(0);

      await digitalExperience.submitOverviewKuery('');
      await expect(searchRequests).toHaveText(String(search.count));
      await expect(rows.filter({ hasText: orders.endpoint })).toHaveCount(1);
    });

    await test.step('has no accessibility violations on the Network tab', async () => {
      const { violations } = await page.checkA11y({ include: ['main'] });
      expect(violations).toHaveLength(0);
    });

    await test.step('keeps the endpoint path visible beside its host on a phone', async () => {
      const { orders } = MOBILE_NETWORK_EXPECTED;
      await page.setViewportSize({ width: 390, height: 844 });

      // The table renders cards here, where a host on one line with its path left the path no width.
      const path = digitalExperience.mobileNetworkEndpoints
        .getByRole('row')
        .filter({ hasText: orders.endpoint })
        .getByTestId('digitalExperienceMobileNetworkEndpointPath');
      await expect(path).toBeVisible();
      expect((await path.boundingBox())?.width ?? 0).toBeGreaterThan(0);
    });

    await test.step('folds the failure classes into a breakdown on a phone, within the screen', async () => {
      const { orders } = MOBILE_NETWORK_EXPECTED;
      const card = digitalExperience.mobileNetworkEndpoints
        .getByRole('row')
        .filter({ hasText: orders.endpoint });

      await expect(card.getByTestId('digitalExperienceMobileNetworkClientErrors')).toHaveCount(0);
      const breakdown = card.getByTestId('digitalExperienceMobileNetworkFailureBreakdown');
      const toggle = breakdown.getByRole('button', { name: 'Failure breakdown' });
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');

      await toggle.click();

      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      const failed = orders.clientErrors + orders.serverErrors + orders.networkFailures;
      await expect(breakdown).toContainText(
        `${failed} of ${orders.withOutcome} requests with a known outcome failed`
      );
      // The sentence wraps, so the card doesn't widen past the screen.
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        390
      );
    });
  });

  test('filters every panel by OS version and network, kept on reload and Back, and clears them', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await digitalExperience.gotoApplication(SUMMARIES_FILTERS_APP, {
      ...SUMMARIES_TIME_RANGE,
      source: 'otel',
      applicationType: 'mobile',
    });
    const allSessions = '5';
    await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText(allSessions);

    await test.step('applies the OS version only after confirming the overlay draft', async () => {
      await digitalExperience.mobileAllFilters.click();
      await digitalExperience.mobileFiltersOverlay.click();
      await digitalExperience.mobileFiltersSearch.fill('Android 15');
      await digitalExperience.mobileFlyoutOption('osVersion', 'Android 15').click();
      await expect(digitalExperience.mobileFiltersApply).toBeEnabled();
      await expect(page).not.toHaveURL(/mobileFilters=/);
      await digitalExperience.mobileFiltersApply.click();
      await expect(digitalExperience.mobileFiltersFlyout).toBeHidden();
      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText('2');
      await expect(digitalExperience.mobilePill('osVersion')).toContainText(
        'OS version: Android 15'
      );
    });

    await test.step('narrows the page to a network too', async () => {
      await digitalExperience.mobileAllFilters.click();
      await digitalExperience.mobileFiltersSearch.fill('Network');
      await digitalExperience.mobileFlyoutOption('network', 'cell').click();
      await digitalExperience.mobileFiltersApply.click();
      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText('1');
      const releaseRow = digitalExperience.mobileReleaseTable
        .getByRole('row')
        .filter({ hasText: SUMMARIES_FILTERS_RELEASE });
      await expect(
        releaseRow.getByTestId('digitalExperienceMobileReleaseSessions')
      ).toHaveAccessibleName('1 (100%)');
      await expect
        .poll(() => digitalExperience.mobileFiltersInUrl())
        .toStrictEqual({
          osVersion: include('Android 15'),
          network: include('cell'),
        });
      await expect(digitalExperience.mobilePill('network')).toContainText('Network: cell');
    });

    await test.step('keeps the filters on reload', async () => {
      await page.reload();
      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText('1');
      await expect(digitalExperience.mobilePill('osVersion')).toContainText(
        'OS version: Android 15'
      );
      await expect(digitalExperience.mobilePill('network')).toContainText('Network: cell');
    });

    await test.step('restores the previous filters with Back', async () => {
      await page.goBack();
      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText('2');
      await expect(digitalExperience.mobilePill('network')).toBeHidden();
      await expect
        .poll(() => digitalExperience.mobileFiltersInUrl())
        .toStrictEqual({
          osVersion: include('Android 15'),
        });
    });

    await test.step('clears every filter at once', async () => {
      await digitalExperience.mobileClearFilters.click();
      await expect(page).not.toHaveURL(/mobileFilters=/);
      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText(allSessions);
      await expect(digitalExperience.mobilePill('osVersion')).toBeHidden();
      await expect(digitalExperience.mobileClearFilters).toBeHidden();
    });
  });

  test('narrows every panel by a KQL query on the session summaries, kept in the URL', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await digitalExperience.gotoApplication(SUMMARIES_FILTERS_APP, {
      ...SUMMARIES_TIME_RANGE,
      source: 'otel',
      applicationType: 'mobile',
    });
    const allSessions = '5';
    await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText(allSessions);

    const overviewKuery = 'os.version : 15* and network.connection_type : "cell"';
    const releaseSessions = digitalExperience.mobileReleaseTable
      .getByRole('row')
      .filter({ hasText: SUMMARIES_FILTERS_RELEASE })
      .getByTestId('digitalExperienceMobileReleaseSessions');

    await test.step('narrows the page to the sessions the query matches', async () => {
      await digitalExperience.submitOverviewKuery(overviewKuery);

      await expect(page).toHaveURL(/[?&]kuery=/);
      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText('1');
      await expect(releaseSessions).toHaveAccessibleName('1 (100%)');
    });

    await test.step('keeps a query of its own on the Crashes tab, apart from the Overview one', async () => {
      // Both crash groups, the Android 14 one included, which the Overview query leaves out.
      await digitalExperience.mobileCrashesTab.click();
      await expect(digitalExperience.overviewKuery).toHaveValue('');
      await expect(digitalExperience.mobileCrashGroupLinks).toHaveCount(2);

      await digitalExperience.submitOverviewKuery('release : "9.9.9"');
      await expect(page).toHaveURL(/crashesKuery=/);
      // The links also go while the request loads: only the prompt says it answered with none.
      await expect(digitalExperience.mobileCrashesEmpty).toContainText(
        'No crash of this application matches the selected environment and filters'
      );
      await expect(digitalExperience.mobileCrashGroupLinks).toHaveCount(0);

      await digitalExperience.mobileOverviewTab.click();
      await expect(digitalExperience.overviewKuery).toHaveValue(overviewKuery);
      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText('1');
    });

    await test.step('refuses a query that does not parse, and keeps the last one', async () => {
      await digitalExperience.submitOverviewKuery('network.connection_type :');

      await expect(digitalExperience.overviewKueryError).toBeVisible();
      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText('1');
    });

    await test.step('shows every session again without the query', async () => {
      await digitalExperience.submitOverviewKuery('');

      await expect(page).not.toHaveURL(/[?&]kuery=/);
      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText(allSessions);
    });
  });
});

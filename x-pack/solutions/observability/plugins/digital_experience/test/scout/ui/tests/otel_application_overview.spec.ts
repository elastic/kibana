/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import AxeBuilder from '@axe-core/playwright';
import type { Locator, ScoutPage } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/ui';
import { SCORED_SESSIONS_TIME_RANGE } from '../../common/fixtures/sessions_data';
import { JS_ERROR_APP, JS_ERROR_TIME_RANGE } from '../../common/fixtures/js_error_data';
import { test, testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import type { SavedViewsResponse } from '../../../../common/saved_views';

const SAVED_VIEWS_PATH = '/internal/digital_experience/views';
const INTERNAL_ORIGIN_HEADERS = { 'x-elastic-internal-origin': 'kibana' };
const SAVED_VIEW_NAME_PREFIX = 'Scout UI view';

/** The `filters` param of the URL: Kibana filters as rison, `negate:!t` for an excluded value. */
const filtersParam = (page: ScoutPage) => new URL(page.url()).searchParams.get('filters') ?? '';

/** The rison of one filter on `key` with these `params`, included (or excluded when `negate`). */
const filtersWith = (key: string, params: string, negate = false) =>
  new RegExp(`key:${key},negate:!${negate ? 't' : 'f'},params:${params}`);

const WIDE_VIEWPORT = { width: 1800, height: 900 };
// The room the row has depends on the navigation beside the page, which is wider on serverless, so
// the narrow window is sized by the width of the page's content. Narrower than the room the whole
// row of filters takes, but wide enough for the query bar and date picker together.
const NARROW_CONTENT_WIDTH = 900;
const NARROW_HEIGHT = 760;
/** How long one attempt at a filter choice waits before it is made again. */
const FILTER_CHOICE_ATTEMPT_MS = 2_000;

// EDOT Browser applications need no ux plugin, so these run on serverless too.
test.describe(
  'Digital Experience EDOT Browser application',
  { tag: DIGITAL_EXPERIENCE_TAGS },
  () => {
    test.beforeAll(async ({ apiServices }) => {
      await apiServices.core.settings(FLAG_ON_OVERRIDE);
    });

    test.beforeEach(async ({ browserAuth, page }) => {
      await browserAuth.loginAsViewer();
      await page.setViewportSize(WIDE_VIEWPORT);
    });

    test.afterEach(async ({ kbnClient }) => {
      const {
        data: { views },
      } = await kbnClient.request<SavedViewsResponse>({
        method: 'GET',
        path: SAVED_VIEWS_PATH,
        headers: INTERNAL_ORIGIN_HEADERS,
      });
      await Promise.all(
        views
          .filter(({ name }) => name.startsWith(SAVED_VIEW_NAME_PREFIX))
          .map(({ id }) =>
            kbnClient.request({
              method: 'DELETE',
              path: `${SAVED_VIEWS_PATH}/${id}`,
              headers: INTERNAL_ORIGIN_HEADERS,
            })
          )
      );
    });

    test.afterAll(async ({ apiServices }) => {
      await apiServices.core.settings(FLAG_RESET_OVERRIDE);
    });

    test('shows the pages, browsers and clicks of the EDOT Browser application', async ({
      pageObjects: { digitalExperience },
    }) => {
      await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
        ...testData.TIME_RANGE,
        source: 'otel',
      });

      await expect(digitalExperience.otelOverviewTopPages).toContainText('/products');
      await expect(digitalExperience.otelOverviewTopPages).toContainText('1.20 s');
      await expect(digitalExperience.otelOverviewBreakdowns).toContainText('Safari');
      await expect(digitalExperience.otelOverviewBreakdowns).toContainText('iPhone');
      // The fixture's page loads are from Germany and France, by their ISO codes. At this width
      // the map's panel lists the countries beside the map.
      await expect(digitalExperience.otelOverviewCountries).toContainText('Germany');
      await expect(digitalExperience.otelOverviewTopClicks).toContainText('#add-to-cart');
    });

    test('shows the Session Apdex tile, with its target and no page-load Apdex, and lets a user with the privilege change its target', async ({
      browserAuth,
      kbnClient,
      pageObjects: { digitalExperience },
    }) => {
      // Changing T needs the privilege to edit the settings: the viewer only reads them.
      await browserAuth.loginAsAdmin();
      const thresholdPath = `/internal/digital_experience/applications/${testData.OTEL_APPS.shop}/apdex_threshold`;
      try {
        // The sessions are summarized from the last day, so the 2021 range of the events can't be rated.
        await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
          ...SCORED_SESSIONS_TIME_RANGE,
          source: 'otel',
        });

        await test.step('shows the Session Apdex with the default target and its trend', async () => {
          await expect(digitalExperience.otelOverviewExperienceScore).toContainText(/\d\.\d{2}/);
          // The Apdex of the page loads is per page, in Top pages: the tile has none.
          await expect(digitalExperience.otelOverviewExperienceScore).not.toContainText(
            'page loads'
          );
          await expect(digitalExperience.otelOverviewApdexThreshold).toHaveText(
            'T = 3 s (default)'
          );
          await expect(digitalExperience.otelOverviewExperienceScoreTrend).toContainText(
            'Session Apdex'
          );
        });

        await test.step('names the new target once it is changed to 2 s', async () => {
          await digitalExperience.apdexThresholdEdit.click();
          await digitalExperience.apdexThresholdInput.fill('2');
          await digitalExperience.apdexThresholdSave.click();

          await expect(digitalExperience.otelOverviewApdexThreshold).toHaveText('T = 2 s');
          await expect(digitalExperience.otelOverviewExperienceScore).toContainText(/\d\.\d{2}/);
          await expect(digitalExperience.otelOverviewExperienceScoreTrend).toContainText('T = 2 s');
        });

        await test.step('shows the Apdex of the top pages', async () => {
          await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
            ...testData.TIME_RANGE,
            source: 'otel',
          });

          await expect(digitalExperience.otelOverviewTopPages).toContainText('Apdex');
          // The page loads of /products took 1.2 s, within both the default T of 3 s and 2 s.
          await expect(digitalExperience.topPageApdexOf('/products')).toHaveText('1.00');
        });
      } finally {
        await kbnClient.request({
          method: 'PUT',
          path: thresholdPath,
          headers: { 'x-elastic-internal-origin': 'kibana' },
          body: { thresholdMs: null },
        });
      }
    });

    test('lists the frustrated elements, linking to the sessions that hit them', async ({
      page,
      pageObjects: { digitalExperience },
    }) => {
      await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
        ...testData.TIME_RANGE,
        source: 'otel',
      });

      const [element] = testData.OTEL_SHOP_USAGE.frustratedElements;
      await expect(digitalExperience.frustrationRow(element.cssSelector)).toContainText(
        `${element.rageClicks} rage`
      );
      await expect(digitalExperience.frustrationRow(element.cssSelector)).toContainText(
        `${element.deadClicks} dead`
      );

      await digitalExperience.frustrationSessionsLink(element.cssSelector).click();

      await expect(page).toHaveURL(/\/otel-shop\/sessions/);
      await expect(page).toHaveURL(/withFrustration=true/);
      await expect(page).toHaveURL(
        new RegExp(`frustrationTarget=${encodeURIComponent(element.cssSelector)}`)
      );
      await expect(page.getByTestId('digitalExperienceSessionsFrustrationTarget')).toHaveText(
        `Element: ${element.cssSelector}`
      );
    });

    test('shows the top errors on the Overview, linked to the Errors tab', async ({
      page,
      pageObjects: { digitalExperience },
    }) => {
      await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
        ...testData.TIME_RANGE,
        source: 'otel',
      });

      await expect(digitalExperience.errorsPanel).toContainText('x is undefined');
      await digitalExperience.errorsViewAll.click();

      await expect(page).toHaveURL(/\/otel-shop\/errors/);
      await expect(digitalExperience.errorsPanel).toContainText('x is undefined');
    });

    test('shows the error groups on the Errors tab, with the stack trace in a flyout', async ({
      pageObjects: { digitalExperience },
    }) => {
      await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
        ...testData.TIME_RANGE,
        source: 'otel',
      });
      await digitalExperience.errorsTab.click();

      await expect(digitalExperience.errorsPanel).toContainText('x is undefined');
      await digitalExperience.errorsPanel
        .getByRole('button', { name: 'x is undefined', exact: true })
        .click();
      await expect(digitalExperience.errorFlyout).toContainText('at checkout (app.js:10:5)');
    });

    test('tracks the error spike and recomputes the peak for Firefox', async ({
      page,
      pageObjects: { digitalExperience },
    }) => {
      await digitalExperience.gotoApplication(JS_ERROR_APP, {
        ...JS_ERROR_TIME_RANGE,
        source: 'otel',
      });
      await digitalExperience.errorsTab.click();
      // The first 150 seconds contain minutes 0, 1 and 2. Firefox occurs at minutes 1 and 4.
      const timeline = page.getByTestId('digitalExperienceErrorTimeline');
      await expect(timeline).toContainText('Peak · 3 errors');
      // How many quick filters fit depends on the width, so the browser is picked in the flyout.
      await page.getByTestId('digitalExperienceErrorsAllFilters').click();
      await page.getByTestId('digitalExperienceErrorsFiltersFlyoutOverlay').click();
      const flyout = page.getByTestId('digitalExperienceErrorsFiltersFlyout');
      await flyout.getByRole('button', { name: 'Browser', exact: true, expanded: false }).click();
      const firefox = page.getByTestId(
        'digitalExperienceErrorsFiltersFlyout-browserOption-Firefox'
      );
      const apply = page.getByTestId('digitalExperienceErrorsFiltersApply');
      // The panel's draft follows the applied filters, so a change to them while it is open clears
      // the choice and leaves Apply disabled. The choice is made again until Apply takes it.
      await expect(async () => {
        await firefox.check({ timeout: FILTER_CHOICE_ATTEMPT_MS });
        await apply.click({ timeout: FILTER_CHOICE_ATTEMPT_MS });
      }).toPass();
      await expect(flyout).toBeHidden();
      await expect(timeline).toContainText('Peak · 1 error');
    });

    test('groups one bug from other builds and browsers on the Errors tab, with its latest stack trace', async ({
      page,
      pageObjects: { digitalExperience },
    }) => {
      await digitalExperience.gotoApplication(JS_ERROR_APP, {
        ...JS_ERROR_TIME_RANGE,
        source: 'otel',
      });
      await digitalExperience.errorsTab.click();

      // Eight errors: four of one bug thrown from two builds in Chrome and Firefox, two without a
      // stack trace and a varying number in their message, and two of other bugs.
      await expect(digitalExperience.errorsPanel.getByTestId('digitalExperienceError')).toHaveCount(
        4
      );
      const summary = page.getByTestId('digitalExperienceErrorSummary');
      await expect(summary).toContainText('Affected sessions');
      await expect(summary.getByText('8', { exact: true })).toBeVisible();

      // The most frequent group has four errors
      const group = digitalExperience.errorsPanel
        .getByRole('row')
        .filter({ has: page.getByText('4', { exact: true }) })
        .getByTestId('digitalExperienceError');
      await group.hover();
      await expect(summary).toContainText('Other groups');
      await group.click();
      await expect(digitalExperience.errorFlyout).toContainText('Occurrence history');
      await expect(
        digitalExperience.errorFlyout.getByTestId('digitalExperienceErrorBrowsers')
      ).toContainText('Firefox');
      await expect(
        digitalExperience.errorFlyout.getByRole('link', { name: 'session-3', exact: true })
      ).toHaveAttribute('href', /sessions\/session-3/);
      await expect(digitalExperience.errorFlyout).toContainText('Latest stack trace');
      // The latest error is Firefox's, whose frames are `fn@url`.
      await expect(digitalExperience.errorFlyout).toContainText(
        'submitTransfer@https://shop.example.com/assets/index-Zq81xKpL.js'
      );
      await expect(page).toHaveURL(/errorGroup=[a-f0-9]{64}/);
      await page.reload();
      await digitalExperience.errorFlyout.getByRole('tab', { name: 'Occurrences' }).click();
      const occurrence = digitalExperience.errorFlyout.getByTestId(
        'digitalExperienceErrorOccurrence'
      );
      await expect(occurrence).toContainText('/checkout');
      await expect(occurrence).toContainText('Version 1.1');
      await expect(occurrence.getByRole('button', { name: 'Next occurrence' })).toBeDisabled();
      await occurrence.getByRole('button', { name: 'First occurrence' }).click();
      await expect(occurrence).toContainText('Version 1.0');
      await expect(occurrence.getByRole('button', { name: 'Previous occurrence' })).toBeDisabled();
      await occurrence.getByRole('button', { name: 'Latest occurrence' }).click();
      await expect(occurrence).toContainText('/checkout');
    });

    test('opens the checkout waterfall without leaving Network', async ({
      page,
      esClient,
      pageObjects: { digitalExperience },
    }) => {
      const index = 'traces-apm-dx183';
      const id = 'dx-checkout-backend';
      const traceId = '00000000000000000000000000000a05';
      // More spans than the flyout shows at once, to check that the rest render when it scrolls.
      const spanIds = Array.from({ length: 60 }, (_, span) => `dx-checkout-span-${span}`);
      const cleanup = () =>
        esClient.deleteByQuery({
          index,
          query: { ids: { values: [id, ...spanIds] } },
          ignore_unavailable: true,
          refresh: true,
        });
      await cleanup();
      try {
        await esClient.bulk({
          index,
          refresh: 'wait_for',
          operations: spanIds.flatMap((spanDocId, span) => [
            { create: { _id: spanDocId } },
            {
              // One after the other, so that their order in the waterfall does not depend on the index.
              '@timestamp': new Date(Date.parse('2021-01-18T12:32:30.011Z') + span).toISOString(),
              trace: { id: traceId },
              processor: { event: 'span', name: 'span' },
              span: {
                id: (0xd00 + span).toString(16).padStart(16, '0'),
                name: `Query ${span}`,
                type: 'db',
                subtype: 'postgresql',
                duration: { us: 100 },
              },
              transaction: { id: '0000000000000c05' },
              parent: { id: '0000000000000c05' },
              event: { outcome: 'success' },
              service: { name: 'checkout-api' },
              agent: { name: 'nodejs', version: '4.0.0' },
            },
          ]),
        });
        await esClient.create({
          index,
          id,
          refresh: 'wait_for',
          document: {
            '@timestamp': '2021-01-18T12:32:30.010Z',
            trace: { id: traceId },
            processor: { event: 'transaction', name: 'transaction' },
            transaction: {
              id: '0000000000000c05',
              name: 'Checkout handler',
              type: 'request',
              sampled: true,
              duration: { us: 30000 },
            },
            event: { duration: 30000000, outcome: 'failure' },
            service: { name: 'checkout-api' },
            agent: { name: 'nodejs', version: '4.0.0' },
          },
        });
        await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
          ...testData.TIME_RANGE,
          source: 'otel',
        });
        await digitalExperience.networkTab.click();
        const trigger = digitalExperience.networkHttpRequests
          .getByRole('row')
          .filter({ hasText: '/api/checkout' })
          .getByTestId('digitalExperienceNetworkTraceMenuButton');
        await trigger.press('Enter');
        await page.getByTestId('digitalExperienceNetworkSlowestTraceLink').press('Enter');
        const flyout = page.getByTestId('digitalExperienceTraceFlyout');
        await expect(flyout.getByRole('heading', { name: 'POST /api/checkout' })).toBeVisible();
        await expect(flyout).toContainText('HTTP 500');
        await expect(flyout).toContainText('50 ms');
        await expect(
          page.getByTestId('digitalExperienceTraceFlyout').getByTestId('waterfall')
        ).toContainText('Checkout handler');
        await expect(page).toHaveURL(/otel-shop\/network/);
        await page.setViewportSize({ width: 390, height: 844 });
        await expect(flyout.getByTestId('waterfall')).toContainText('Checkout handler');
        await expect(flyout.getByTestId('digitalExperienceCopyTraceId')).toBeVisible();
        // The flyout scrolls the waterfall, not its body, so rows past the first screen render.
        const waterfall = flyout.getByTestId('waterfall');
        await expect(waterfall.getByText('Query 59')).toBeHidden();
        await waterfall.getByText('Query 0').hover();
        // The rows measure as they render, so the list grows under the wheel: scroll until the end.
        await expect(async () => {
          await page.mouse.wheel(0, 2000);
          await expect(waterfall.getByText('Query 59')).toBeVisible({ timeout: 1000 });
        }).toPass();
        await page.keyboard.press('Escape');
        await expect(flyout).toBeHidden();
        await expect(trigger).toBeFocused();
      } finally {
        await cleanup();
      }
    });

    test('shows the requests and the render-blocking resources on the Network tab', async ({
      pageObjects: { digitalExperience },
    }) => {
      await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
        ...testData.TIME_RANGE,
        source: 'otel',
      });
      await digitalExperience.networkTab.click();

      await expect(digitalExperience.networkHttpRequests).toContainText(
        'https://otel-shop.example.com/api/checkout'
      );
      await expect(digitalExperience.networkHttpRequests).toContainText('100% (1)');
      const coverage = digitalExperience.networkHttpRequests.getByTestId(
        'digitalExperienceHostCoverage'
      );
      await expect(
        coverage.getByRole('row').filter({ hasText: 'otel-shop.example.com' })
      ).toContainText('20%');
      await expect(coverage.getByRole('link', { name: /EDOT Browser setup/ })).toBeVisible();
      await expect(digitalExperience.networkSlowestResources).toContainText('app.js');
      await expect(digitalExperience.networkSlowestResources).toContainText('Render-blocking');
    });

    test('keeps the EDOT Browser Overview headings in order', async ({
      page,
      pageObjects: { digitalExperience },
    }) => {
      await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
        ...testData.TIME_RANGE,
        source: 'otel',
      });
      await expect(
        digitalExperience.otelOverviewVitals.getByRole('heading', {
          level: 2,
          name: 'Core web vitals',
        })
      ).toBeVisible();

      // `page.checkA11y` only reports serious and critical violations, and heading-order is moderate.
      const { violations } = await new AxeBuilder({ page })
        .include('main')
        .withRules(['heading-order'])
        .analyze();
      expect(violations).toStrictEqual([]);
    });

    test('narrows the EDOT Browser Overview by its filters, and keeps them across the tabs', async ({
      page,
      pageObjects: { digitalExperience },
    }) => {
      await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
        ...testData.TIME_RANGE,
        source: 'otel',
      });
      await expect(digitalExperience.otelOverviewPageLoads).toContainText(
        testData.OTEL_SHOP_PAGE_LOADS
      );

      await test.step('lists each browser with its page loads', async () => {
        await digitalExperience.overviewFilter('browser').click();

        const list = digitalExperience.overviewFilterList('browser');
        await expect(list).toContainText(
          new RegExp(`Chrome\\s*${testData.OTEL_SHOP_CHROME_PAGE_LOADS}`)
        );
        await expect(list).toContainText(
          new RegExp(`Safari\\s*${testData.OTEL_SHOP_SAFARI_PAGE_LOADS}`)
        );
        await page.keyboard.press('Escape');
      });

      await test.step('narrows the page loads to a browser', async () => {
        await digitalExperience.selectOverviewFilter('browser', 'Safari');

        await expect(digitalExperience.otelOverviewPageLoads).toContainText(
          testData.OTEL_SHOP_SAFARI_PAGE_LOADS
        );
        await expect
          .poll(() => filtersParam(page))
          .toMatch(filtersWith('browser', '\\(query:Safari\\)'));
      });

      await test.step('narrows the pages, breakdowns and top errors too', async () => {
        await expect(digitalExperience.otelOverviewBreakdowns).toContainText('Safari');
        await expect(digitalExperience.otelOverviewBreakdowns).not.toContainText('Chrome');
        await expect(digitalExperience.otelOverviewTopPages).not.toContainText('/products');
        // Its empty state shows once the errors have loaded; a panel still loading has no error
        // text either, so only this proves the error is gone.
        await expect(digitalExperience.errorsPanelEmpty).toBeVisible();
        await expect(digitalExperience.errorsPanel).not.toContainText('x is undefined');
      });

      await test.step('lists the values of the other filters among that browser only', async () => {
        await digitalExperience.overviewAllFilters.click();
        await digitalExperience.overviewFiltersOverlay.click();
        await digitalExperience.expandOverviewFilter('OS');

        await expect(digitalExperience.overviewFlyoutValues('os')).toContainText(/iOS\s*1/);
        await expect(digitalExperience.overviewFlyoutOption('os', 'macOS')).toBeHidden();
        await digitalExperience.overviewFiltersCancel.click();
      });

      await test.step('lists the other browsers still, as a filter ignores its own selection', async () => {
        await digitalExperience.overviewFilter('browser').click();

        await expect(digitalExperience.overviewFilterList('browser')).toContainText(
          new RegExp(`Chrome\\s*${testData.OTEL_SHOP_CHROME_PAGE_LOADS}`)
        );
        await page.keyboard.press('Escape');
      });

      await test.step('survives a reload', async () => {
        await page.reload();

        await expect(digitalExperience.otelOverviewPageLoads).toContainText(
          testData.OTEL_SHOP_SAFARI_PAGE_LOADS
        );
        await expect(digitalExperience.overviewPill('browser')).toContainText('Browser: Safari');
      });

      await test.step('keeps the filters on the Errors tab, which they narrow too', async () => {
        await digitalExperience.errorsViewAll.click();

        await expect(page).toHaveURL(/\/otel-shop\/errors/);
        await expect
          .poll(() => filtersParam(page))
          .toMatch(filtersWith('browser', '\\(query:Safari\\)'));
        // Wait for the loaded empty state: the panel shows no error text while it loads either.
        await expect(digitalExperience.errorsPanelEmpty).toBeVisible();
        await expect(digitalExperience.errorsPanel).not.toContainText('x is undefined');

        await digitalExperience.overviewTab.click();
        await expect
          .poll(() => filtersParam(page))
          .toMatch(filtersWith('browser', '\\(query:Safari\\)'));
      });

      await test.step('carries over to the Sessions tab and back', async () => {
        await digitalExperience.sessionsTab.click();
        await expect(page).toHaveURL(/\/sessions/);
        await expect(page).toHaveURL(/browser=Safari/);

        await digitalExperience.overviewTab.click();
        await expect
          .poll(() => filtersParam(page))
          .toMatch(filtersWith('browser', '\\(query:Safari\\)'));
        await expect(digitalExperience.otelOverviewPageLoads).toContainText(
          testData.OTEL_SHOP_SAFARI_PAGE_LOADS
        );
      });

      await test.step('shows every page load again once the filters are cleared', async () => {
        await digitalExperience.overviewClearFilters.click();

        await expect(digitalExperience.otelOverviewPageLoads).toContainText(
          testData.OTEL_SHOP_PAGE_LOADS
        );
        await expect.poll(() => filtersParam(page)).toBe('');
      });
    });

    test('excludes a value and picks several at once, in the row and in the All filters flyout', async ({
      page,
      pageObjects: { digitalExperience },
    }) => {
      await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
        ...testData.TIME_RANGE,
        source: 'otel',
      });
      await expect(digitalExperience.otelOverviewPageLoads).toContainText(
        testData.OTEL_SHOP_PAGE_LOADS
      );
      // Without the Safari one: Chrome's and the page load that has no browser.
      const withoutSafari = String(
        Number(testData.OTEL_SHOP_PAGE_LOADS) - Number(testData.OTEL_SHOP_SAFARI_PAGE_LOADS)
      );

      await test.step('leaves out the page loads of an excluded browser', async () => {
        await digitalExperience.excludeOverviewFilter('browser', 'Safari');

        await expect(digitalExperience.otelOverviewPageLoads).toContainText(withoutSafari);
        await expect(digitalExperience.overviewPill('browser', { exclude: true })).toContainText(
          'NOT Browser: Safari'
        );
        await expect
          .poll(() => filtersParam(page))
          .toMatch(filtersWith('browser', '\\(query:Safari\\)', true));
      });

      await test.step('lists the excluded value still, so it can be included again', async () => {
        await digitalExperience.overviewFilter('browser').click();

        await expect(digitalExperience.overviewFilterOption('browser', 'Safari')).toBeVisible();
        await expect(digitalExperience.overviewFilterExclude('browser', 'Safari')).toHaveAttribute(
          'aria-pressed',
          'true'
        );
        await page.keyboard.press('Escape');
      });

      await test.step('keeps the browser exclusion on Sessions and back on Overview', async () => {
        await digitalExperience.sessionsTab.click();

        await expect(page).toHaveURL(/\/sessions/);
        await expect(
          page.getByTestId('digitalExperienceSessionsPill-browser-excluded')
        ).toContainText('NOT Browser: Safari');

        await digitalExperience.overviewTab.click();
        await expect
          .poll(() => filtersParam(page))
          .toMatch(filtersWith('browser', '\\(query:Safari\\)', true));
        await expect(digitalExperience.otelOverviewPageLoads).toContainText(withoutSafari);
      });

      await test.step('applies the picks of all the filters together from the flyout', async () => {
        await digitalExperience.overviewAllFilters.click();
        await digitalExperience.overviewFiltersOverlay.click();
        await expect(digitalExperience.overviewFiltersApply).toBeDisabled();

        // The excluded Safari becomes included, next to Chrome and macOS.
        await digitalExperience.overviewFlyoutOption('browser', 'Safari').click();
        await digitalExperience.overviewFlyoutOption('browser', 'Chrome').click();
        await digitalExperience.expandOverviewFilter('OS');
        await digitalExperience.overviewFlyoutOption('os', 'macOS').click();
        await expect
          .poll(() => filtersParam(page))
          .toMatch(filtersWith('browser', '\\(query:Safari\\)', true));
        await digitalExperience.overviewFiltersApply.click();

        await expect(digitalExperience.overviewFiltersFlyout).toBeHidden();
        // Chrome or Safari, on macOS: the three Chrome page loads.
        await expect(digitalExperience.otelOverviewPageLoads).toContainText(
          testData.OTEL_SHOP_CHROME_PAGE_LOADS
        );
        await expect(digitalExperience.overviewPill('browser')).toContainText(
          'Browser: Safari, Chrome'
        );
        await expect(digitalExperience.overviewPill('os')).toContainText('OS: macOS');
        await expect
          .poll(() => filtersParam(page))
          .toMatch(filtersWith('browser', '!\\(Safari,Chrome\\)'));
        await expect.poll(() => filtersParam(page)).toMatch(filtersWith('os', '\\(query:macOS\\)'));
      });

      await test.step('removes the values of a filter with its pill', async () => {
        await digitalExperience.overviewPill('os').getByRole('button').click();

        await expect(digitalExperience.overviewPill('os')).toBeHidden();
        await expect.poll(() => filtersParam(page)).not.toContain('key:os');
        await expect(digitalExperience.overviewPill('browser')).toBeVisible();
      });

      await test.step('removes every filter with Clear all', async () => {
        await digitalExperience.overviewAllFilters.click();
        await digitalExperience.overviewFiltersReset.click();
        await digitalExperience.overviewFiltersApply.click();

        await expect(digitalExperience.otelOverviewPageLoads).toContainText(
          testData.OTEL_SHOP_PAGE_LOADS
        );
        await expect.poll(() => filtersParam(page)).toBe('');
      });
    });

    test('filters by a row of the breakdowns or the top pages, and takes the filter off when it is clicked again', async ({
      pageObjects: { digitalExperience },
    }) => {
      await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
        ...testData.TIME_RANGE,
        source: 'otel',
      });
      await expect(digitalExperience.otelOverviewPageLoads).toContainText(
        testData.OTEL_SHOP_PAGE_LOADS
      );

      await test.step('narrows the Overview to the browser that was clicked', async () => {
        await digitalExperience.overviewBreakdownFilter('browser', 'Safari').click();

        await expect(digitalExperience.otelOverviewPageLoads).toContainText(
          testData.OTEL_SHOP_SAFARI_PAGE_LOADS
        );
        await expect(digitalExperience.overviewPill('browser')).toContainText('Browser: Safari');
        await expect(
          digitalExperience.overviewBreakdownFilter('browser', 'Safari')
        ).toHaveAttribute('aria-pressed', 'true');
      });

      await test.step('takes the filter off when the row is clicked again', async () => {
        await digitalExperience.overviewBreakdownFilter('browser', 'Safari').click();

        await expect(digitalExperience.overviewPill('browser')).toBeHidden();
        await expect(digitalExperience.otelOverviewPageLoads).toContainText(
          testData.OTEL_SHOP_PAGE_LOADS
        );
      });

      await test.step('narrows the page loads to a page of the top pages', async () => {
        await digitalExperience.overviewTopPageFilter('/products').click();

        await expect(digitalExperience.overviewPill('pageUrl')).toContainText(
          'Page: https://otel-shop.example.com/products'
        );
        await expect(digitalExperience.otelOverviewPageLoads).toContainText('2');
      });
    });

    test('narrows the Overview by the version of the application', async ({
      pageObjects: { digitalExperience },
    }) => {
      await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
        ...testData.TIME_RANGE,
        source: 'otel',
      });
      await expect(digitalExperience.otelOverviewPageLoads).toContainText(
        testData.OTEL_SHOP_PAGE_LOADS
      );

      await digitalExperience.overviewAllFilters.click();
      await expect(digitalExperience.overviewFiltersAutoApply).toBeChecked();
      await digitalExperience.expandOverviewFilter('App version');
      // Two of the page loads have version 1.2.0, the other three 1.3.0.
      await expect(digitalExperience.overviewFlyoutOption('appVersion', '1.3.0')).toBeVisible();
      await digitalExperience.overviewFlyoutOption('appVersion', '1.2.0').click();

      await expect(digitalExperience.otelOverviewPageLoads).toContainText('2');
      await expect(digitalExperience.overviewFiltersFlyout).toBeVisible();
      await expect(digitalExperience.overviewPill('appVersion')).toContainText(
        'App version: 1.2.0'
      );
    });

    test('narrows the page loads by text the URL contains, and by text it does not', async ({
      pageObjects: { digitalExperience },
    }) => {
      await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
        ...testData.TIME_RANGE,
        source: 'otel',
      });
      await expect(digitalExperience.otelOverviewPageLoads).toContainText(
        testData.OTEL_SHOP_PAGE_LOADS
      );

      await test.step('keeps the page loads whose URL contains the text, whatever its case', async () => {
        await digitalExperience.overviewAllFilters.click();
        await digitalExperience.overviewFiltersOverlay.click();
        await digitalExperience.expandOverviewFilter('URL contains');
        await digitalExperience.addOverviewFlyoutText('PRODUCTS');
        await digitalExperience.overviewFiltersApply.click();

        // Two of the page loads are of /products.
        await expect(digitalExperience.otelOverviewPageLoads).toContainText('2');
        await expect(digitalExperience.overviewPill('pageContains')).toContainText(
          'URL contains: PRODUCTS'
        );
      });

      await test.step('leaves out the page loads whose URL contains the text when it is excluded', async () => {
        await digitalExperience.overviewAllFilters.click();
        await digitalExperience.overviewFlyoutExclude('pageContains', 'PRODUCTS').click();
        await digitalExperience.overviewFiltersApply.click();

        await expect(digitalExperience.otelOverviewPageLoads).toContainText('3');
        await expect(
          digitalExperience.overviewPill('pageContains', { exclude: true })
        ).toContainText('NOT URL contains: PRODUCTS');
      });
    });

    test('saves the filters as a view, applies it from the Views menu, and deletes it', async ({
      browserAuth,
      page,
      pageObjects: { digitalExperience },
    }) => {
      // Saving needs the privilege to change the views: the viewer only reads them.
      await browserAuth.loginAsAdmin();
      const name = `${SAVED_VIEW_NAME_PREFIX} ${Date.now()}`;
      await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
        ...testData.TIME_RANGE,
        source: 'otel',
      });
      await expect(digitalExperience.otelOverviewPageLoads).toContainText(
        testData.OTEL_SHOP_PAGE_LOADS
      );
      const views = page.getByTestId('digitalExperienceOverviewSavedViews');
      const apply = page.getByTestId(`digitalExperienceSavedViewApply-${name}`);

      await test.step('saves the Overview as a view', async () => {
        await digitalExperience.selectOverviewFilter('browser', 'Safari');
        await expect(digitalExperience.otelOverviewPageLoads).toContainText(
          testData.OTEL_SHOP_SAFARI_PAGE_LOADS
        );

        await views.click();
        await page.getByTestId('digitalExperienceSavedViewName').fill(name);
        await page.getByTestId('digitalExperienceSavedViewSave').click();

        await expect(apply).toBeVisible();
        await expect(page.getByTestId('digitalExperienceSavedViewName')).toHaveValue('');
      });

      await test.step('refuses a second view with the same name', async () => {
        await page.getByTestId('digitalExperienceSavedViewName').fill(name.toLowerCase());
        await page.getByTestId('digitalExperienceSavedViewSave').click();

        await expect(page.getByTestId('digitalExperienceSavedViewError')).toContainText('exists');
        await page.keyboard.press('Escape');
      });

      await test.step('applies the view in place of the filters of the moment', async () => {
        await digitalExperience.overviewClearFilters.click();
        await expect(digitalExperience.otelOverviewPageLoads).toContainText(
          testData.OTEL_SHOP_PAGE_LOADS
        );

        await views.click();
        await apply.click();

        await expect(digitalExperience.overviewPill('browser')).toContainText('Browser: Safari');
        await expect(digitalExperience.otelOverviewPageLoads).toContainText(
          testData.OTEL_SHOP_SAFARI_PAGE_LOADS
        );
      });

      await test.step('deletes the view after asking', async () => {
        await views.click();
        await page.getByTestId(`digitalExperienceSavedViewDelete-${name}`).click();
        await page.getByTestId(`digitalExperienceSavedViewConfirmDelete-${name}`).click();

        await expect(apply).toBeHidden();
      });
    });

    test('lists a view for someone who can only read it, without a way to change it', async ({
      kbnClient,
      page,
      pageObjects: { digitalExperience },
    }) => {
      const name = `${SAVED_VIEW_NAME_PREFIX} ${Date.now()}`;
      await kbnClient.request({
        method: 'POST',
        path: SAVED_VIEWS_PATH,
        headers: INTERNAL_ORIGIN_HEADERS,
        body: { name },
      });

      await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
        ...testData.TIME_RANGE,
        source: 'otel',
      });
      await page.getByTestId('digitalExperienceOverviewSavedViews').click();

      await expect(page.getByTestId(`digitalExperienceSavedViewApply-${name}`)).toBeVisible();
      await expect(page.getByTestId('digitalExperienceSavedViewName')).toBeHidden();
      await expect(page.getByTestId(`digitalExperienceSavedViewDelete-${name}`)).toBeHidden();
    });

    test('shows the load time at the percentile picked, and keeps it in the URL', async ({
      page,
      pageObjects: { digitalExperience },
    }) => {
      await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
        ...testData.TIME_RANGE,
        source: 'otel',
      });
      await expect(digitalExperience.overviewLoadTime).toContainText('Load time (p75)');
      await expect(digitalExperience.overviewPercentile).toHaveValue('75');

      await digitalExperience.overviewPercentile.selectOption('95');

      await expect(digitalExperience.overviewLoadTime).toContainText('Load time (p95)');
      await expect(page).toHaveURL(/percentile=95/);

      await page.reload();

      await expect(digitalExperience.overviewLoadTime).toContainText('Load time (p95)');
      await expect(digitalExperience.overviewPercentile).toHaveValue('95');

      await digitalExperience.overviewPercentile.selectOption('75');
      await expect(page).not.toHaveURL(/percentile=/);
    });

    test('narrows the Overview with a KQL query, and shows a query that does not parse', async ({
      page,
      pageObjects: { digitalExperience },
    }) => {
      await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
        ...testData.TIME_RANGE,
        source: 'otel',
      });
      await expect(digitalExperience.otelOverviewPageLoads).toContainText(
        testData.OTEL_SHOP_PAGE_LOADS
      );

      await test.step('keeps the page loads the query matches', async () => {
        await digitalExperience.submitOverviewKuery('browser.name : "Chrome"');

        await expect(digitalExperience.otelOverviewPageLoads).toContainText(
          testData.OTEL_SHOP_CHROME_PAGE_LOADS
        );
        await expect(page).toHaveURL(/kuery=/);
      });

      await test.step('survives a reload', async () => {
        await page.reload();

        await expect(digitalExperience.otelOverviewPageLoads).toContainText(
          testData.OTEL_SHOP_CHROME_PAGE_LOADS
        );
        await expect(digitalExperience.overviewKuery).toHaveValue('browser.name : "Chrome"');
      });

      await test.step('works together with a filter', async () => {
        await digitalExperience.overviewAllFilters.click();
        await digitalExperience.overviewFiltersOverlay.click();
        await digitalExperience.expandOverviewFilter('OS');
        await digitalExperience.overviewFlyoutExclude('os', 'macOS').click();
        await digitalExperience.overviewFiltersApply.click();

        await expect(digitalExperience.otelOverviewPageLoads).toContainText('0');
      });

      await test.step('says where a query does not parse, and keeps the Overview as it was', async () => {
        // No bracket: the bar closes one as it is typed, which would make the query valid.
        await digitalExperience.submitOverviewKuery('browser.name :');

        await expect(digitalExperience.overviewKueryError).toBeVisible();
        await expect(page).toHaveURL(/kuery=browser\.name/);
      });

      await test.step('refuses a field named by a pattern, which no field has the name of', async () => {
        await digitalExperience.submitOverviewKuery('browser.*: "Chrome"');

        await expect(digitalExperience.overviewKueryError).toContainText(
          'browser.* has a wildcard'
        );
        await expect(page).toHaveURL(/kuery=browser\.name/);
      });

      await test.step('shows every page load again once the query and the filter are removed', async () => {
        await digitalExperience.submitOverviewKuery('');
        // Each URL update starts from the URL as it is, so the next one waits for this one.
        await expect(page).not.toHaveURL(/kuery=/);
        await digitalExperience.overviewClearFilters.click();

        await expect(digitalExperience.otelOverviewPageLoads).toContainText(
          testData.OTEL_SHOP_PAGE_LOADS
        );
        await expect(page).not.toHaveURL(/kuery=/);
      });
    });

    test('keeps the query and date picker together when quick filters move to another row', async ({
      page,
      pageObjects: { digitalExperience },
    }) => {
      await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
        ...testData.TIME_RANGE,
        source: 'otel',
        // A link written by hand: one phrase filter, as Kibana filters in rison.
        filters:
          "!((meta:(key:pageUrl,negate:!f,params:(query:'https://otel-shop.example.com/'),type:phrase)))",
      });
      // The page narrows the page loads, so only the end of the loading is waited for.
      await expect(digitalExperience.otelOverviewPageLoads).not.toContainText('--');

      const rowOf = async (locator: Locator): Promise<number> =>
        Math.round((await locator.boundingBox())?.y ?? -1);

      await test.step('keeps exact pages in All filters even when there is room', async () => {
        await expect(digitalExperience.overviewFilter('browser')).toBeVisible();
        await expect(digitalExperience.overviewFilter('pageUrl')).toBeHidden();
        expect(await rowOf(digitalExperience.overviewDatePicker)).toBeLessThan(
          (await rowOf(digitalExperience.overviewKuery)) + 20
        );
      });

      await test.step('moves the quick filters below the query when narrow', async () => {
        const wideContent = await digitalExperience.otelOverviewKpis.boundingBox();
        await page.setViewportSize({
          width: Math.round(WIDE_VIEWPORT.width - (wideContent?.width ?? 0) + NARROW_CONTENT_WIDTH),
          height: NARROW_HEIGHT,
        });

        await expect(digitalExperience.overviewFilter('browser')).toBeVisible();
        await expect
          .poll(async () => {
            const picker = await rowOf(digitalExperience.overviewDatePicker);
            const query = await rowOf(digitalExperience.overviewKuery);
            const browser = await rowOf(digitalExperience.overviewFilter('browser'));
            return Math.abs(picker - query) < 20 && browser > query + 20;
          })
          .toBe(true);

        // The query bar stays inside the page, instead of spilling over the navigation.
        const query = await digitalExperience.overviewKuery.boundingBox();
        const kpis = await digitalExperience.otelOverviewKpis.boundingBox();
        expect(query?.x ?? -1).toBeGreaterThanOrEqual((kpis?.x ?? 0) - 1);
      });

      await test.step('keeps what a hidden filter selects as a pill, and in the flyout', async () => {
        await expect(digitalExperience.overviewPill('pageUrl')).toContainText(
          'Page: https://otel-shop.example.com/'
        );
        await expect(digitalExperience.overviewAllFilters).toBeVisible();

        await digitalExperience.overviewAllFilters.click();
        await digitalExperience.overviewFiltersOverlay.click();
        await expect(
          digitalExperience.overviewFlyoutOption('pageUrl', 'https://otel-shop.example.com/')
        ).toBeChecked();
        await digitalExperience.overviewFiltersCancel.click();
      });

      await test.step('brings the filter buttons back onto the same row when the window grows', async () => {
        await page.setViewportSize(WIDE_VIEWPORT);

        await expect(digitalExperience.overviewFilter('browser')).toBeVisible();
        await expect
          .poll(async () =>
            Math.abs(
              (await rowOf(digitalExperience.overviewFilter('browser'))) -
                (await rowOf(digitalExperience.overviewKuery))
            )
          )
          .toBeLessThan(20);
      });
    });

    test('expands the KQL bar over the row while it has the focus, and gives the row back after', async ({
      pageObjects: { digitalExperience },
    }) => {
      await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
        ...testData.TIME_RANGE,
        source: 'otel',
      });
      await expect(digitalExperience.otelOverviewPageLoads).toContainText(
        testData.OTEL_SHOP_PAGE_LOADS
      );
      const widthOf = async (locator: Locator): Promise<number> =>
        Math.round((await locator.boundingBox())?.width ?? 0);
      const resting = await widthOf(digitalExperience.overviewKuery);

      await test.step('takes the width of the row, over the filters and the date picker', async () => {
        await digitalExperience.overviewKuery.click();

        await expect
          .poll(() => widthOf(digitalExperience.overviewKuery))
          .toBeGreaterThan(resting + 400);
        const bar = await digitalExperience.overviewKuery.boundingBox();
        const picker = await digitalExperience.overviewDatePicker.boundingBox();
        expect((bar?.x ?? 0) + (bar?.width ?? 0)).toBeGreaterThanOrEqual(
          (picker?.x ?? Infinity) + (picker?.width ?? 0) - 1
        );
      });

      await test.step('goes back to its place when the focus leaves', async () => {
        // The suggestions it opened cover the page, so the focus is taken away directly.
        await digitalExperience.overviewKuery.blur();

        // Placed by its neighbours rather than a width: the row's other controls can still change
        // width as the page loads, and the bar takes what they leave. The row wraps, so a bar left
        // too wide shows as the date picker falling to a second row.
        await expect
          .poll(async () => {
            const bar = await digitalExperience.overviewKuery.boundingBox();
            const environment = await digitalExperience.environmentFilter.boundingBox();
            const picker = await digitalExperience.overviewDatePicker.boundingBox();
            const endsBeforeEnvironment =
              (bar?.x ?? 0) + (bar?.width ?? Infinity) <= (environment?.x ?? 0) + 1;
            const pickerOnItsRow = Math.abs((picker?.y ?? Infinity) - (bar?.y ?? 0)) < 20;
            return endsBeforeEnvironment && pickerOnItsRow;
          })
          .toBe(true);
        await expect(digitalExperience.overviewFilter('browser')).toBeVisible();
      });
    });

    test('makes the Trends panel as tall as the Core Web Vitals panel, with its charts filling it', async ({
      pageObjects: { digitalExperience },
    }) => {
      await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
        ...testData.TIME_RANGE,
        source: 'otel',
      });
      await expect(digitalExperience.otelOverviewPageLoads).toContainText(
        testData.OTEL_SHOP_PAGE_LOADS
      );
      await expect(digitalExperience.otelOverviewTrends).toBeVisible();

      await expect
        .poll(async () => {
          const vitals = await digitalExperience.otelOverviewVitals.boundingBox();
          const trends = await digitalExperience.otelOverviewTrends.boundingBox();
          return Math.abs((vitals?.height ?? 0) - (trends?.height ?? -1));
        })
        .toBeLessThan(2);

      // The last chart, the sessions, reaches the bottom of the panel, minus its padding, instead of
      // leaving room.
      await expect
        .poll(async () => {
          const trends = await digitalExperience.otelOverviewTrends.boundingBox();
          const lastRow = await digitalExperience.otelOverviewSessionsTrend.boundingBox();
          return (
            (trends?.y ?? 0) + (trends?.height ?? 0) - ((lastRow?.y ?? 0) + (lastRow?.height ?? 0))
          );
        })
        .toBeLessThan(40);
    });
  }
);

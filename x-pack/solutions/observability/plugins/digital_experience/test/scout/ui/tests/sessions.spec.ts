/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-oblt/ui';
import { test } from '../fixtures';
import {
  DETAILED_SESSION,
  FIREFOX_SESSIONS,
  FRUSTRATED_SESSION,
  SESSION_COUNT,
  SESSIONS_APP,
  SESSIONS_TIME_RANGE,
  SESSIONS_WITH_JS_ERRORS,
} from '../../common/fixtures/sessions_data';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';

test.describe('Digital Experience sessions', { tag: DIGITAL_EXPERIENCE_TAGS }, () => {
  test.beforeAll(async ({ apiServices }) => {
    await apiServices.core.settings(FLAG_ON_OVERRIDE);
  });

  test.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginAsViewer();
  });

  test.afterAll(async ({ apiServices }) => {
    await apiServices.core.settings(FLAG_RESET_OVERRIDE);
  });

  test('opens the Sessions tab of an EDOT Browser application, keeping the time range', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await digitalExperience.gotoApplications(SESSIONS_TIME_RANGE);
    await digitalExperience.applicationLink(SESSIONS_APP).click();
    await digitalExperience.sessionsTab.click();

    await expect(digitalExperience.sessionsTab).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(new RegExp(`/${SESSIONS_APP}/sessions\\?`));
    await expect(page).toHaveURL(
      new RegExp(`rangeFrom=${encodeURIComponent(SESSIONS_TIME_RANGE.rangeFrom)}`)
    );
    await expect(page).toHaveURL(
      new RegExp(`rangeTo=${encodeURIComponent(SESSIONS_TIME_RANGE.rangeTo)}`)
    );
    await expect(digitalExperience.sessionRow(DETAILED_SESSION.id)).toBeVisible();
  });

  test('filters, searches and pages through the sessions', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await digitalExperience.gotoSessions(SESSIONS_APP, { perPage: '10' }, SESSIONS_TIME_RANGE);
    await expect(digitalExperience.sessionsKpi('total')).toContainText(String(SESSION_COUNT));

    await test.step('pages through the sessions', async () => {
      await expect(digitalExperience.sessionsTable.rows).toHaveCount(10);
      await digitalExperience.gotoSessionsPage(2);
      await expect(digitalExperience.sessionsTable.rows).toHaveCount(SESSION_COUNT - 10);
      await expect(page).toHaveURL(/page=1/);
    });

    await test.step('keeps the sessions with JS errors, from the first page', async () => {
      await digitalExperience.sessionsKpi('jsErrors').click();

      await expect(digitalExperience.sessionsTable.rows).toHaveCount(SESSIONS_WITH_JS_ERRORS);
      await expect(digitalExperience.sessionsKpi('jsErrors').getByRole('checkbox')).toBeChecked();
      await expect(digitalExperience.sessionsKpi('total')).toContainText(String(SESSION_COUNT));
      await expect(page).toHaveURL(/withJsErrors=true/);
      await expect(page).not.toHaveURL(/page=/);
    });

    await test.step('combines issues and restores both selections on reload', async () => {
      await digitalExperience.sessionsKpi('failedRequests').click();
      await expect(digitalExperience.sessionsTable.rows).toHaveCount(1);
      await expect(digitalExperience.sessionRow(DETAILED_SESSION.id)).toBeVisible();
      await page.reload();
      await expect(digitalExperience.sessionsKpi('jsErrors').getByRole('checkbox')).toBeChecked();
      await expect(
        digitalExperience.sessionsKpi('failedRequests').getByRole('checkbox')
      ).toBeChecked();
      await expect(digitalExperience.sessionsTable.rows).toHaveCount(1);
    });

    await test.step('narrows to a browser', async () => {
      await digitalExperience.sessionsClearFilters.click();
      await digitalExperience.selectSessionsFacet('browser', 'Firefox');

      await expect(digitalExperience.sessionsTable.rows).toHaveCount(FIREFOX_SESSIONS);
      await expect(page).toHaveURL(/browser=Firefox/);
    });

    await test.step('finds a session by its user', async () => {
      await digitalExperience.sessionsClearFilters.click();
      await digitalExperience.sessionsSearch.fill('jane');

      await expect(digitalExperience.sessionsTable.rows).toHaveCount(1);
      await expect(digitalExperience.sessionRow(DETAILED_SESSION.id)).toContainText(
        DETAILED_SESSION.user
      );
      await expect(page).toHaveURL(/search=jane/);
    });
  });

  test('filters sessions by frustration signals', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await digitalExperience.gotoSessions(SESSIONS_APP, { perPage: '10' }, SESSIONS_TIME_RANGE);

    const tile = digitalExperience.sessionsKpi('frustration');
    await expect(tile.getByTestId('digitalExperienceSessionsKpiValue-frustration')).toHaveText('1');
    await expect(digitalExperience.sessionsKpi('total')).toContainText(String(SESSION_COUNT));

    await tile.getByTestId('digitalExperienceSessionsFrustrationHint').click();
    await expect(tile.getByRole('checkbox')).not.toBeChecked();
    await tile.click();

    await expect(digitalExperience.sessionsTable.rows).toHaveCount(1);
    await expect(digitalExperience.sessionRow(FRUSTRATED_SESSION.id)).toBeVisible();
    await expect(page).toHaveURL(/withFrustration=true/);

    await tile.click();
    await expect(digitalExperience.sessionsTable.rows).toHaveCount(10);
    await expect(page).not.toHaveURL(/withFrustration=/);
  });

  test('filters sessions by experience rating, and rates each row', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await page.setViewportSize({ width: 1800, height: 900 });
    await digitalExperience.gotoSessions(SESSIONS_APP, { perPage: '10' }, SESSIONS_TIME_RANGE);
    await expect(digitalExperience.sessionRow(FRUSTRATED_SESSION.id)).toBeVisible();

    await digitalExperience.selectSessionsExperience('Frustrated');

    await expect(page).toHaveURL(/experience=frustrated/);
    await expect(digitalExperience.sessionRow(FRUSTRATED_SESSION.id)).toBeVisible();
    await expect(
      digitalExperience
        .sessionRow(FRUSTRATED_SESSION.id)
        .getByTestId('digitalExperienceSessionExperience-frustrated')
    ).toHaveText('Frustrated');
    // Every listed row is frustrated, and the list has narrowed.
    await expect(
      digitalExperience.sessionsTable.rows.filter({
        hasNot: digitalExperience.sessionExperience('frustrated'),
      })
    ).toHaveCount(0);
    await expect(digitalExperience.sessionsTable.rows).not.toHaveCount(SESSION_COUNT);
  });

  test('draws a non-empty chart and highlights the selected issues', async ({
    pageObjects: { digitalExperience },
  }) => {
    await digitalExperience.gotoSessions(SESSIONS_APP, {}, SESSIONS_TIME_RANGE);

    const chart = digitalExperience.sessionsChart;
    await expect(chart).toContainText('With JS errors or failed requests');
    await expect(chart.getByRole('figure')).toBeAttached();

    await digitalExperience.sessionsKpi('jsErrors').click();

    await expect(chart).not.toContainText('or failed requests');
    await expect(chart).toContainText('With JS errors');
    await expect(chart.getByRole('figure')).toBeAttached();
  });

  test('marks the journey step where a JS error happened', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await digitalExperience.gotoSessions(SESSIONS_APP, {}, SESSIONS_TIME_RANGE);

    const journey = digitalExperience
      .sessionRow(DETAILED_SESSION.id)
      .getByTestId('digitalExperienceSessionJourney');
    await expect(journey).toContainText(`${DETAILED_SESSION.pages.length} pages`);
    await expect(journey).not.toContainText('/products');
    await journey.click();
    await expect(journey).toHaveAttribute('aria-expanded', 'true');
    const steps = page.getByTestId('digitalExperienceSessionJourneyStep');
    await expect(steps).toHaveCount(DETAILED_SESSION.pages.length);
    // Marked on its second page, where the errors happened, and not on its last, which is clean.
    await expect(steps.filter({ hasText: /^\/products$/ })).toHaveAttribute('data-marked', 'true');
    await expect(steps.filter({ hasText: /^\/cart$/ })).not.toHaveAttribute('data-marked', 'true');
  });

  test('opens a session when its row is clicked', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await digitalExperience.gotoSessions(SESSIONS_APP, {}, SESSIONS_TIME_RANGE);

    await digitalExperience
      .sessionRow(DETAILED_SESSION.id)
      .getByText(DETAILED_SESSION.user)
      .click();

    await expect(page).toHaveURL(new RegExp(`/sessions/${DETAILED_SESSION.id}\\?`));
  });

  test('picks the columns of the table from its header, and keeps them for the application', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await digitalExperience.gotoSessions(SESSIONS_APP, {}, SESSIONS_TIME_RANGE);
    const headers = digitalExperience.sessionsColumnHeaders;
    await expect(headers.filter({ hasText: 'Clicks' })).toHaveCount(0);

    await digitalExperience.toggleSessionsColumn('clicks');

    await expect(headers.filter({ hasText: 'Clicks' })).toHaveCount(1);
    await page.reload();
    await expect(headers.filter({ hasText: 'Clicks' })).toHaveCount(1);
  });

  test('opens a session with its waterfall and journey, then goes back to the same list', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await digitalExperience.gotoSessions(
      SESSIONS_APP,
      { withJsErrors: 'true' },
      SESSIONS_TIME_RANGE
    );
    await digitalExperience.sessionLink(DETAILED_SESSION.id).click();

    await test.step('summarizes the session', async () => {
      // Who and when are in the page header; the summary carries the session's own details.
      await expect(page.getByTestId('digitalExperienceSessionUser')).toContainText(
        DETAILED_SESSION.user
      );
      await expect(digitalExperience.sessionSummary).toContainText(DETAILED_SESSION.id);
    });

    await test.step('draws a segment per page visit and marks the error', async () => {
      await expect(digitalExperience.sessionWaterfallSegments).toHaveCount(
        DETAILED_SESSION.pages.length
      );
      await expect(digitalExperience.sessionWaterfallErrors).toHaveCount(1);
    });

    await test.step('lists what happened on each page', async () => {
      await expect(digitalExperience.sessionPageVisits).toHaveCount(DETAILED_SESSION.pages.length);
      const cart = digitalExperience.sessionPageVisits.filter({
        hasText: DETAILED_SESSION.pages[2],
      });
      await expect(cart).toHaveCount(1);
      await expect(cart.getByTestId('digitalExperienceSessionEvent-error')).toContainText(
        DETAILED_SESSION.errorMessage
      );
    });

    await test.step('opens the cart request waterfall and returns to the same visit', async () => {
      const cart = digitalExperience.sessionPageVisits.filter({
        hasText: DETAILED_SESSION.pages[2],
      });
      await cart
        .getByTestId('digitalExperienceActivityRequest')
        .getByRole('button', { name: /POST/ })
        .click();
      const trigger = cart.getByTestId('digitalExperienceRequestTraceLink');
      await trigger.press('Enter');
      const flyout = page.getByTestId('digitalExperienceTraceFlyout');
      await expect(flyout.getByTestId('waterfall')).toContainText('Cart handler');
      await page.keyboard.press('Escape');
      await expect(flyout).toBeHidden();
      await expect(trigger).toBeFocused();
      await expect(digitalExperience.sessionSummary).toContainText(DETAILED_SESSION.id);
    });

    await test.step('leads from the failed badge of a page to its failed request', async () => {
      const cart = digitalExperience.sessionPageVisits.filter({
        hasText: DETAILED_SESSION.pages[2],
      });
      const failed = cart
        .getByTestId('digitalExperienceActivityRequest')
        .filter({ hasText: 'POST' });
      // Fold the request first, so the badge has to open it again.
      await failed.getByRole('button', { name: /POST/ }).click();
      await expect(failed.getByRole('button', { name: /POST/ })).toHaveAttribute(
        'aria-expanded',
        'false'
      );

      await cart.getByTestId('digitalExperienceVisitFailed').click();
      await expect(failed).toHaveAttribute('data-highlighted', 'true');
      await expect(failed.getByRole('button', { name: /POST/ })).toHaveAttribute(
        'aria-expanded',
        'true'
      );
      await expect(failed).toBeInViewport();
    });

    await test.step('goes back to the list with its filters and time range', async () => {
      // The header's back, not the breadcrumb: serverless renders breadcrumbs in its project
      // header. Both lead back to the same list; unit tests cover the breadcrumb's link.
      await digitalExperience.sessionBack.click();

      await expect(page).toHaveURL(/withJsErrors=true/);
      await expect(page).toHaveURL(
        new RegExp(`rangeFrom=${encodeURIComponent(SESSIONS_TIME_RANGE.rangeFrom)}`)
      );
      await expect(digitalExperience.sessionsTable.rows).toHaveCount(SESSIONS_WITH_JS_ERRORS);
    });
  });
});

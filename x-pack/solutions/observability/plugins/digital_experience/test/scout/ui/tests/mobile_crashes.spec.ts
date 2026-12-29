/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-oblt/ui';
import { test } from '../fixtures';
import {
  SUMMARIES_APP,
  SUMMARIES_NPE_SESSION,
  SUMMARIES_TIME_RANGE,
} from '../../common/fixtures/mobile_data';
import { mobileFilters } from '../../common/fixtures/mobile_filters';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';

test.describe('Digital Experience mobile crashes', { tag: DIGITAL_EXPERIENCE_TAGS }, () => {
  test.beforeAll(async ({ apiServices }) => {
    await apiServices.core.settings(FLAG_ON_OVERRIDE);
  });

  test.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginAsViewer();
  });

  test.afterAll(async ({ apiServices }) => {
    await apiServices.core.settings(FLAG_RESET_OVERRIDE);
  });

  test("lists a mobile application's crash groups and opens one's detail", async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    // The API spec and the table's component tests check the ranking and the New badges.
    await test.step('lists the crash groups', async () => {
      await digitalExperience.gotoMobileCrashes(SUMMARIES_APP, {}, SUMMARIES_TIME_RANGE);

      await expect(digitalExperience.mobileCrashesTab).toBeVisible();
      await expect(
        digitalExperience.mobileCrashGroupLinks.filter({
          hasText: 'java.lang.NullPointerException',
        })
      ).toBeVisible();
    });

    await test.step('has no accessibility violations on the Crashes tab', async () => {
      const { violations } = await page.checkA11y({ include: ['main'] });
      expect(violations).toHaveLength(0);
    });

    await test.step("opens a group's detail, kept in the URL across a reload", async () => {
      await digitalExperience.mobileCrashGroupLinks
        .filter({ hasText: 'java.lang.NullPointerException' })
        .click();

      await expect(page).toHaveURL(/crashGroup=/);
      await expect(digitalExperience.mobileCrashStacktrace).toContainText('Cart.open');
      await page.reload();
      await expect(digitalExperience.mobileCrashStacktrace).toContainText('Cart.open');
    });

    // The API spec and the flyout's component tests check each row.
    await test.step('lists the session before the crash, with the crash', async () => {
      await expect(
        digitalExperience.mobileCrashTimeline.rows.filter({ hasText: 'At the crash' })
      ).toHaveCount(1);
    });

    await test.step('has no accessibility violations in the detail', async () => {
      const { violations } = await page.checkA11y({
        include: ['[data-test-subj="digitalExperienceMobileCrashFlyout"]'],
      });
      expect(violations).toHaveLength(0);
    });

    await test.step('closes the detail, and drops it from the URL', async () => {
      await digitalExperience.mobileCrashFlyout.getByTestId('euiFlyoutCloseButton').click();

      await expect(digitalExperience.mobileCrashFlyout).toBeHidden();
      await expect(page).not.toHaveURL(/crashGroup=/);
    });

    await test.step("opens the crash's mobile session detail page", async () => {
      await digitalExperience.mobileCrashGroupLinks
        .filter({ hasText: 'java.lang.NullPointerException' })
        .click();
      await digitalExperience.mobileCrashOpenSession.click();

      await expect(page).toHaveURL(new RegExp(`/sessions/${SUMMARIES_NPE_SESSION}`));
      await expect(page).toHaveURL(/fromCrash=/);
      await expect(digitalExperience.mobileSessionDetailPage).toBeVisible();
      await expect(digitalExperience.mobileSessionTimeline).toBeVisible();
    });
  });

  test('switches to the ANRs and hangs, kept in the URL, and opens a freeze group', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await digitalExperience.gotoMobileCrashes(SUMMARIES_APP, {}, SUMMARIES_TIME_RANGE);

    await test.step('groups the freezes from the toggle', async () => {
      await digitalExperience.mobileCrashKindFreezes.click();

      await expect(page).toHaveURL(/crashKind=freezes/);
      // Each has one event, so their order is not fixed.
      await expect(digitalExperience.mobileCrashGroupLinks).toHaveCount(2);
      for (const type of ['ApplicationNotResponding', 'Hang']) {
        await expect(
          digitalExperience.mobileCrashGroupLinks.filter({ hasText: type })
        ).toBeVisible();
      }
    });

    await test.step("shows the latest freeze's duration and whether it killed the app, across a reload", async () => {
      await digitalExperience.mobileCrashGroupLinks
        .filter({ hasText: 'ApplicationNotResponding' })
        .click();

      await expect(digitalExperience.mobileCrashContext).toContainText('Killed the appYes');
      await page.reload();
      await expect(digitalExperience.mobileCrashContext).toContainText('Duration7.50 s');
    });
  });

  test('keeps the push panel and its applied filters on reload and across mobile tabs', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await page.setViewportSize({ width: 1800, height: 900 });
    await digitalExperience.gotoMobileCrashes(SUMMARIES_APP, {}, SUMMARIES_TIME_RANGE);
    const flyout = digitalExperience.mobileFiltersFlyout;

    await test.step('auto-applies a release without closing the panel', async () => {
      await digitalExperience.mobileAllFilters.click();
      await expect(digitalExperience.mobileFiltersAutoApply).toBeChecked();
      await expect(flyout.locator(digitalExperience.environmentFilter)).toBeVisible();
      await expect(flyout.locator(digitalExperience.mobileCrashesSavedViews)).toBeVisible();
      await digitalExperience.mobileFlyoutOption('release', '1.0.0').click();
      await expect(digitalExperience.mobileCrashGroupLinks).toHaveText(['SIGSEGV']);
      await expect(digitalExperience.mobilePill('release')).toContainText('Release: 1.0.0');
      await expect(flyout).toBeVisible();
    });

    await test.step('restores the open panel on reload', async () => {
      await page.reload();
      await expect(digitalExperience.mobileCrashGroupLinks).toHaveText(['SIGSEGV']);
      await expect(digitalExperience.mobileFlyoutOption('release', '1.0.0')).toBeChecked();
    });

    await test.step('shares the selection but switches the Views menu with the tab', async () => {
      await digitalExperience.mobileOverviewTab.click();
      await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText('2');
      await expect(flyout.locator(digitalExperience.mobileOverviewSavedViews)).toBeVisible();
      await expect(digitalExperience.mobileFlyoutOption('release', '1.0.0')).toBeChecked();

      await digitalExperience.mobileCrashesTab.click();
      await expect(page).toHaveURL(/\/crashes\?/);
      await expect(flyout.locator(digitalExperience.mobileCrashesSavedViews)).toBeVisible();
      await expect
        .poll(() => digitalExperience.mobileFiltersInUrl())
        .toStrictEqual({
          release: [{ value: '1.0.0', exclude: false }],
        });
      await expect(digitalExperience.mobileCrashGroupLinks).toHaveText(['SIGSEGV']);
    });
  });

  test('restores a saved freeze view without replacing the Overview query', async ({
    kbnClient,
    page,
    pageObjects: { digitalExperience },
  }) => {
    const name = `Android freezes ${Date.now()}`;
    const overviewKuery = 'network.connection_type : "wifi"';
    const crashesKuery = 'release : "2.0.0"';
    const path = '/internal/digital_experience/views';
    const headers = { 'x-elastic-internal-origin': 'kibana' };
    const { data } = await kbnClient.request<{ id: string }>({
      method: 'POST',
      path,
      headers,
      body: {
        name,
        tab: 'mobileCrashes',
        crashKind: 'freezes',
        mobileFilters: mobileFilters({ os: ['Android'] }),
        kuery: crashesKuery,
      },
    });
    try {
      await digitalExperience.gotoMobileCrashes(
        SUMMARIES_APP,
        {
          mobileFilters: mobileFilters({ release: ['1.0.0'] }),
          kuery: overviewKuery,
          crashesKuery: 'release : "1.0.0"',
        },
        SUMMARIES_TIME_RANGE
      );
      await expect(digitalExperience.mobileCrashGroupLinks).toHaveText(['SIGSEGV']);

      await test.step('replaces the release, Crashes query and grouping', async () => {
        await digitalExperience.applyMobileCrashesView(name);
        await expect(page).toHaveURL(/crashKind=freezes/);
        await expect(digitalExperience.overviewKuery).toHaveValue(crashesKuery);
        await expect
          .poll(() => digitalExperience.mobileFiltersInUrl())
          .toStrictEqual({
            os: [{ value: 'Android', exclude: false }],
          });
        await expect(digitalExperience.mobileCrashGroupLinks).toHaveText([
          'ApplicationNotResponding',
        ]);
      });

      await test.step('applies the shared OS filter alongside the original Overview query', async () => {
        await digitalExperience.mobileOverviewTab.click();
        await expect(digitalExperience.overviewKuery).toHaveValue(overviewKuery);
        await expect(digitalExperience.mobilePill('os')).toContainText('OS: Android');
        await expect(digitalExperience.mobileKpiValue('Sessions')).toHaveText('1');
      });
    } finally {
      await kbnClient.request({ method: 'DELETE', path: `${path}/${data.id}`, headers });
    }
  });
});

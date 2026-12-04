/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-oblt/ui';
import { test } from '../fixtures';
import { CRASH_APPS, NPE_LATEST_SESSION } from '../../common/fixtures/mobile_crash_data';
import { MOBILE_APPS } from '../../common/fixtures/mobile_data';
import { mobileFilters } from '../../common/fixtures/mobile_filters';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';

const NPE_TYPE = 'java.lang.NullPointerException';

const WIDE_VIEWPORT = { width: 1800, height: 900 };

/** Room in the type's cell beyond the badge: its padding, but not a shortened type beside it. */
const NARROW_CELL_ROOM = 48;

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
    pageObjects: { digitalExperience, discover },
  }) => {
    // The API spec and the table's component tests check the ranking and the New badges.
    await test.step('lists the crash groups', async () => {
      await digitalExperience.gotoMobileCrashes(CRASH_APPS.android);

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
      await expect(digitalExperience.mobileCrashStacktrace).toContainText('MainActivity.onResume');
      await page.reload();
      await expect(digitalExperience.mobileCrashStacktrace).toContainText('MainActivity.onResume');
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

    await test.step("opens the crash's session in Discover", async () => {
      await digitalExperience.mobileCrashGroupLinks
        .filter({ hasText: 'java.lang.NullPointerException' })
        .click();
      await digitalExperience.mobileCrashOpenSession.click();

      await expect(page).toHaveURL(/\/app\/discover/);
      await expect.poll(() => discover.getEsqlQueryValue()).toContain(NPE_LATEST_SESSION);
      // Its raw documents: the screen, the POST as sent three times, the GET, two taps, and the
      // crash.
      await expect(discover.getHitCountLocator()).toHaveText('8');
    });
  });

  test("keeps a group's New badge whole, under its type when the column is too narrow for both", async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await page.setViewportSize(WIDE_VIEWPORT);
    await digitalExperience.gotoMobileCrashes(CRASH_APPS.android);
    const cell = digitalExperience.mobileCrashGroupCell(NPE_TYPE);
    const type = cell.getByTestId('digitalExperienceMobileCrashGroup');
    const badge = cell.getByTestId('digitalExperienceMobileCrashGroupNew');
    await expect(badge).toHaveText('New in 4.2.0');

    const wideBadge = await badge.boundingBox();
    const wideCell = await cell.boundingBox();
    const badgeWidth = wideBadge?.width ?? 0;
    expect(badgeWidth).toBeGreaterThan(0);

    // The other columns have fixed widths, so the type's takes all that the window loses.
    await page.setViewportSize({
      width: Math.round(
        WIDE_VIEWPORT.width - (wideCell?.width ?? 0) + badgeWidth + NARROW_CELL_ROOM
      ),
      height: WIDE_VIEWPORT.height,
    });

    await expect
      .poll(async () => {
        const [typeBox, badgeBox] = await Promise.all([type.boundingBox(), badge.boundingBox()]);
        return {
          isUnderType: (badgeBox?.y ?? 0) >= (typeBox?.y ?? 0) + (typeBox?.height ?? 0) - 1,
          isWhole: Math.abs((badgeBox?.width ?? 0) - badgeWidth) <= 1,
        };
      })
      .toStrictEqual({ isUnderType: true, isWhole: true });
  });

  test('switches to the ANRs and hangs, kept in the URL, and opens a freeze group', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await digitalExperience.gotoMobileCrashes(MOBILE_APPS.freezesMobile);

    await test.step('groups the freezes from the toggle', async () => {
      await digitalExperience.mobileCrashKindFreezes.click();

      await expect(page).toHaveURL(/crashKind=freezes/);
      await expect(digitalExperience.mobileCrashGroupLinks).toHaveText([
        'ApplicationNotResponding',
        'AppHang',
      ]);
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

  test('reaches the Crashes tab from the Overview, keeping the filters', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await digitalExperience.gotoMobileCrashes(CRASH_APPS.android, {
      mobileFilters: mobileFilters({ release: ['4.1.0'] }),
    });
    await expect(digitalExperience.mobileCrashGroupLinks).toHaveText([
      'java.lang.IllegalStateException',
    ]);

    await digitalExperience.mobileOverviewTab.click();
    await expect(digitalExperience.mobileKpis).toBeVisible();
    await digitalExperience.mobileCrashesTab.click();

    await expect(page).toHaveURL(/\/crashes\?/);
    expect(new URL(page.url()).searchParams.get('mobileFilters')).toContain('4.1.0');
    await expect(digitalExperience.mobileCrashGroupLinks).toHaveText([
      'java.lang.IllegalStateException',
    ]);
  });
});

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
  SUMMARIES_EXPECTED,
  SUMMARIES_NPE_SESSION,
  SUMMARIES_TIME_RANGE,
} from '../../common/fixtures/mobile_data';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';

test.describe('Digital Experience mobile sessions', { tag: DIGITAL_EXPERIENCE_TAGS }, () => {
  test.beforeAll(async ({ apiServices }) => {
    await apiServices.core.settings(FLAG_ON_OVERRIDE);
  });

  test.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginAsViewer();
  });

  test.afterAll(async ({ apiServices }) => {
    await apiServices.core.settings(FLAG_RESET_OVERRIDE);
  });

  // The API spec checks the counts and the filters of the list, and the component tests each
  // control; this goes through what a person does with the tab and a session's page.
  test("lists a mobile application's sessions, narrows them, and opens a session's timeline", async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await test.step('lists the sessions, each with its rating', async () => {
      await digitalExperience.gotoMobileSessions(SUMMARIES_APP, {}, SUMMARIES_TIME_RANGE);

      await expect(digitalExperience.mobileSessionsTable).toBeVisible();
      await expect(digitalExperience.mobileSessionRows).toHaveCount(SUMMARIES_EXPECTED.sessions);
      await expect(digitalExperience.mobileSessionRatings).toHaveCount(SUMMARIES_EXPECTED.sessions);
    });

    await test.step('has no accessibility violations on the Sessions tab', async () => {
      const { violations } = await page.checkA11y({ include: ['main'] });
      expect(violations).toHaveLength(0);
    });

    await test.step('narrows the list to the crashed sessions, kept in the URL across a reload', async () => {
      await digitalExperience.mobileSessionsTile('crashes').click();
      await expect(digitalExperience.mobileSessionsIssue('crashes')).toBeChecked();

      await expect(page).toHaveURL(/withCrashes=true/);
      await expect(digitalExperience.mobileSessionRows).not.toHaveCount(0);
      await expect(digitalExperience.mobileSessionRows).not.toHaveCount(
        SUMMARIES_EXPECTED.sessions
      );
      for (const row of await digitalExperience.mobileSessionRows.all()) {
        await expect(row).toContainText(/crash/i);
      }

      await page.reload();
      await expect(digitalExperience.mobileSessionsIssue('crashes')).toBeChecked();
      await expect(digitalExperience.mobileSessionRows).not.toHaveCount(
        SUMMARIES_EXPECTED.sessions
      );

      await digitalExperience.mobileSessionsTile('crashes').click();
      await expect(digitalExperience.mobileSessionsIssue('crashes')).not.toBeChecked();
      await expect(digitalExperience.mobileSessionRows).toHaveCount(SUMMARIES_EXPECTED.sessions);
    });

    await test.step('narrows the list to the frustrated sessions, as many as the filter says', async () => {
      // The option gives the number of sessions of the rating, e.g. `Frustrated (3)`.
      const option = await digitalExperience.mobileSessionsExperience
        .getByRole('option', { name: /Frustrated/ })
        .innerText();
      const frustrated = Number(/\((\d+)\)/.exec(option)?.[1]);
      expect(frustrated).toBeGreaterThan(0);

      await digitalExperience.mobileSessionsExperience.selectOption('frustrated');

      await expect(page).toHaveURL(/experience=frustrated/);
      await expect(digitalExperience.mobileSessionRows).toHaveCount(frustrated);
      for (const rating of await digitalExperience.mobileSessionRatings.all()) {
        await expect(rating).toHaveText('Frustrated');
      }

      await digitalExperience.mobileSessionsExperience.selectOption({ label: 'Any experience' });
      await expect(digitalExperience.mobileSessionRows).toHaveCount(SUMMARIES_EXPECTED.sessions);
    });

    await test.step('finds a session by a part of its ID in the search bar', async () => {
      await digitalExperience.submitOverviewKuery('android-2');

      await expect(page).toHaveURL(/sessionsKuery=android-2/);
      await expect(digitalExperience.mobileSessionRows).toHaveCount(1);
      await expect(digitalExperience.mobileSessionRow(SUMMARIES_NPE_SESSION)).toBeVisible();
    });

    await test.step("opens the session's page, with its timeline and its crash", async () => {
      await digitalExperience.mobileSessionRow(SUMMARIES_NPE_SESSION).click();

      await expect(page).toHaveURL(new RegExp(`/sessions/${SUMMARIES_NPE_SESSION}`));
      await expect(digitalExperience.mobileSessionDetailPage).toBeVisible();
      await expect(digitalExperience.mobileSessionTimeline).toBeVisible();
      await expect(digitalExperience.mobileTimelineEvents).not.toHaveCount(0);
      await expect(digitalExperience.mobileTimelineCrash).toContainText('NullPointerException');
    });

    await test.step('has no accessibility violations on the session page', async () => {
      const { violations } = await page.checkA11y({ include: ['main'] });
      expect(violations).toHaveLength(0);
    });

    await test.step('jumps to the crash and opens it', async () => {
      await digitalExperience.mobileTimelineJumpToCrash.click();

      await expect(page.getByTestId('digitalExperienceMobileTimelineStacktrace')).toBeVisible();
    });
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-oblt/ui';
import { test, testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_WITH_UX_TAGS } from '../../tags';
import { SCORED_SESSIONS_TIME_RANGE } from '../../common/fixtures/sessions_data';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';

const { SERVICE_NAME, OTEL_APPS, STAGING_ENVIRONMENT, LIST_TIME_RANGE } = testData;

// The metrics of each application are asserted by the applications API specs.
// Failing: See https://github.com/elastic/kibana/issues/312434
test.describe.skip(
  'Digital Experience applications list',
  { tag: DIGITAL_EXPERIENCE_WITH_UX_TAGS },
  () => {
    test.beforeAll(async ({ apiServices }) => {
      await apiServices.core.settings(FLAG_ON_OVERRIDE);
    });

    test.beforeEach(async ({ browserAuth, pageObjects: { digitalExperience } }) => {
      await browserAuth.loginAsViewer();
      await digitalExperience.gotoApplications(LIST_TIME_RANGE);
    });

    test.afterAll(async ({ apiServices }) => {
      await apiServices.core.settings(FLAG_RESET_OVERRIDE);
    });

    test('shows the Session Apdex of an EDOT Browser application with its default target, and sorts by it', async ({
      pageObjects: { digitalExperience },
    }) => {
      // The sessions are summarized from the last day, so a range from 2021 can't be scored.
      await digitalExperience.gotoApplications(SCORED_SESSIONS_TIME_RANGE);

      await test.step('shows the score with the default target', async () => {
        const score = digitalExperience.applicationExperienceScore(OTEL_APPS.shop);

        await expect(score).toContainText(/\d\.\d{2}/);
        await expect(score).toContainText('T = 3 s (default)');
      });

      await test.step('sorts by the Session Apdex column in both directions', async () => {
        const header = digitalExperience.applicationsSessionApdexHeader;

        await header.getByText('Session Apdex', { exact: true }).click();
        await expect(header).toHaveAttribute('aria-sort', 'ascending');
        await expect(digitalExperience.applicationRow(OTEL_APPS.shop)).toBeVisible();

        await header.getByText('Session Apdex', { exact: true }).click();
        await expect(header).toHaveAttribute('aria-sort', 'descending');
        await expect(digitalExperience.applicationExperienceScore(OTEL_APPS.shop)).toContainText(
          /\d\.\d{2}/
        );
      });
    });

    test('lists the applications of both sources and narrows them with the filters', async ({
      page,
      pageObjects: { digitalExperience },
    }) => {
      await test.step('shows the summary and the page loads over time', async () => {
        await expect(digitalExperience.summary).toBeVisible();
        // The chart's figure wraps a canvas drawn over it, so it's attached but has no size of its own.
        await expect(digitalExperience.pageLoadsChart.getByRole('figure')).toBeAttached();
      });

      await test.step('says the range starts before the oldest kept sessions', async () => {
        await expect(digitalExperience.sessionsRetention).toContainText(
          'Sessions are built from the last'
        );
      });

      await test.step('shows one EDOT Browser row with a hint for a name with both sources', async () => {
        await expect(digitalExperience.applicationRow(SERVICE_NAME)).toContainText('EDOT Browser');
        await expect(digitalExperience.classicDataHint(SERVICE_NAME)).toBeVisible();
      });

      await test.step('lists only the Classic RUM rows by source, and both again', async () => {
        await digitalExperience.selectSource('Classic RUM');

        await expect(page).toHaveURL(/sourceFilter=classic/);
        await expect(digitalExperience.applicationRow(SERVICE_NAME)).toContainText('Classic RUM');
        await expect(digitalExperience.applicationLink(OTEL_APPS.shop)).toBeHidden();
        // The sessions only hold EDOT Browser applications.
        await expect(digitalExperience.sessionsRetention).toBeHidden();

        await digitalExperience.selectSource('All sources');

        await expect(page).not.toHaveURL(/sourceFilter=/);
        await expect(digitalExperience.applicationLink(OTEL_APPS.shop)).toBeVisible();
      });

      await test.step('searches the applications by name', async () => {
        await digitalExperience.search.fill('checkout');

        await expect(digitalExperience.applicationLink(OTEL_APPS.checkout)).toBeVisible();
        await expect(digitalExperience.applicationLink(OTEL_APPS.shop)).toBeHidden();

        await digitalExperience.search.fill('');

        await expect(digitalExperience.applicationLink(OTEL_APPS.shop)).toBeVisible();
      });

      await test.step('lists only the selected environment, "Not defined", and all again', async () => {
        await digitalExperience.selectEnvironment(STAGING_ENVIRONMENT);

        await expect(page).toHaveURL(new RegExp(`environment=${STAGING_ENVIRONMENT}`));
        await expect(digitalExperience.applicationLink(OTEL_APPS.docs)).toBeVisible();
        await expect(digitalExperience.applicationLink(OTEL_APPS.shop)).toBeHidden();

        await digitalExperience.selectEnvironment('Not defined');

        await expect(page).toHaveURL(/environment=ENVIRONMENT_NOT_DEFINED/);
        await expect(digitalExperience.applicationLink(OTEL_APPS.blog)).toBeVisible();
        await expect(digitalExperience.applicationLink(OTEL_APPS.docs)).toBeHidden();

        await digitalExperience.selectEnvironment('All');

        await expect(page).not.toHaveURL(/environment=/);
        await expect(digitalExperience.applicationLink(OTEL_APPS.shop)).toBeVisible();
      });

      await test.step('removes an invalid source from the URL and lists every source', async () => {
        await digitalExperience.gotoApplications({ ...LIST_TIME_RANGE, sourceFilter: 'invalid' });

        await expect(page).not.toHaveURL(/sourceFilter=/);
        await expect(digitalExperience.applicationLink(OTEL_APPS.shop)).toBeVisible();
      });
    });
  }
);

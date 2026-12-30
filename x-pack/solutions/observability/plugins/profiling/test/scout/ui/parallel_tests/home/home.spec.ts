/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/ui';
import { APP_HEADER_TEST_SUBJECTS } from '@kbn/app-header/test_subjects';
import { test, testData } from '../../fixtures';

// Stateful only: Universal Profiling is not supported on serverless (its setup, status and
// storage explorer routes are not registered there). Serverless will get profiling through
// OTel profiling data instead, which needs its own tests. See
// https://github.com/elastic/kibana/issues/297749
test.describe('Home page', { tag: tags.stateful.classic }, () => {
  const { rangeFrom } = testData.PROFILING_TEST_DATES;
  const rangeTo = '2023-04-18T00:05:00.000Z';

  test.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginAsAdmin();
  });

  test('opens Profiling UI when user has privileges', async ({
    pageObjects: { profilingHomePage },
  }) => {
    await profilingHomePage.gotoWithTimeRange(rangeFrom, rangeTo);
    await profilingHomePage.expectTopNContent();
    // The default location is Stacktraces > Executables, so we check for content specific to that tab.
    await expect(
      profilingHomePage.page.getByTestId(APP_HEADER_TEST_SUBJECTS.title).getByText('Stacktraces')
    ).toBeVisible();
  });

  test('navigates through the tabs', async ({ pageObjects: { profilingHomePage }, page }) => {
    await profilingHomePage.gotoWithTimeRange(rangeFrom, rangeTo);
    await profilingHomePage.expectUrlToInclude('/app/profiling/stacktraces/executables');

    await profilingHomePage.clickTab('Threads');
    await profilingHomePage.expectUrlToInclude('/app/profiling/stacktraces/threads');
    expect(page.url()).toContain('/app/profiling/stacktraces/threads');

    await profilingHomePage.clickTab('Traces');
    await profilingHomePage.expectUrlToInclude('/app/profiling/stacktraces/traces');
    expect(page.url()).toContain('/app/profiling/stacktraces/traces');

    await profilingHomePage.clickTab('Hosts');
    await profilingHomePage.expectUrlToInclude('/app/profiling/stacktraces/hosts');
    expect(page.url()).toContain('/app/profiling/stacktraces/hosts');

    await profilingHomePage.clickTab('Deployments');
    await profilingHomePage.expectUrlToInclude('/app/profiling/stacktraces/deployments');
    expect(page.url()).toContain('/app/profiling/stacktraces/deployments');

    await profilingHomePage.clickTab('Containers');
    await profilingHomePage.expectUrlToInclude('/app/profiling/stacktraces/containers');
    expect(page.url()).toContain('/app/profiling/stacktraces/containers');
  });
});

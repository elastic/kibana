/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/ui';
import { APP_HEADER_TEST_SUBJECTS } from '@kbn/app-header/test_subjects';
import { ProfilingSchema } from '@kbn/profiling-utils';
import { test, testData } from '../../fixtures';

// Stateful only: Universal Profiling is not supported on serverless (its setup, status and
// storage explorer routes are not registered there). Serverless will get profiling through
// OTel profiling data instead, which needs its own tests. See
// https://github.com/elastic/kibana/issues/297749
test.describe('Storage explorer page', { tag: tags.stateful.classic }, () => {
  const { rangeFrom, rangeTo } = testData.PROFILING_TEST_DATES;

  test.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginAsAdmin();
  });

  test('loads storage explorer with real data', async ({
    pageObjects: { profilingStorageExplorerPage },
  }) => {
    await profilingStorageExplorerPage.gotoWithTimeRange(rangeFrom, rangeTo);
    await expect(
      profilingStorageExplorerPage.page
        .getByTestId(APP_HEADER_TEST_SUBJECTS.title)
        .getByText('Storage explorer')
    ).toBeVisible();
  });

  test('remembers that the OpenTelemetry callout was dismissed', async ({
    page,
    pageObjects: { profilingStorageExplorerPage },
  }) => {
    await test.step('dismiss the callout', async () => {
      // The callout shows because the global setup loads OTel profiling data
      await profilingStorageExplorerPage.gotoWithTimeRange(rangeFrom, rangeTo);
      await expect(profilingStorageExplorerPage.otelNotSupportedCallout).toBeVisible();

      await profilingStorageExplorerPage.dismissOtelNotSupportedCallout();
      await expect(profilingStorageExplorerPage.otelNotSupportedCallout).toBeHidden();
    });

    await test.step('reload the page', async () => {
      await page.reload();
      await expect(page.getByTestId('storageExplorer_hostBreakdownTab')).toBeVisible();
      await expect(profilingStorageExplorerPage.otelNotSupportedCallout).toBeHidden();
    });
  });

  test('Host agent breakdown tab displays host agent details', async ({
    pageObjects: { profilingStorageExplorerPage },
  }) => {
    await profilingStorageExplorerPage.gotoWithTimeRange(rangeFrom, rangeTo);

    const firstRowProbabilisticValues = profilingStorageExplorerPage.page.getByTestId(
      'profilingStorageExplorerHostsTableProjectId'
    );
    await expect(firstRowProbabilisticValues).toContainText('3145700');
    await expect(
      profilingStorageExplorerPage.page.getByTestId('hostId_8457605156473051743')
    ).toContainText('[8457605156473051743]');
    await expect(
      profilingStorageExplorerPage.page.getByTestId('hostId_8457605156473051743')
    ).toHaveAttribute(
      'href',
      `/app/profiling/flamegraphs/flamegraph?kuery=host.id%3A%20%228457605156473051743%22&rangeFrom=${encodeURIComponent(
        rangeFrom
      )}&rangeTo=${encodeURIComponent(rangeTo)}&schema=${ProfilingSchema.ECS}`
    );
  });

  test('Summary stats tab will still load with kuery', async ({
    pageObjects: { profilingStorageExplorerPage },
  }) => {
    await profilingStorageExplorerPage.gotoWithTimeRange(rangeFrom, rangeTo, 'host.id : "1234"');
    await expect(
      profilingStorageExplorerPage.page
        .getByTestId(APP_HEADER_TEST_SUBJECTS.title)
        .getByText('Storage explorer')
    ).toBeVisible();
  });

  test('Data breakdown tab displays correct values per index', async ({
    pageObjects: { profilingStorageExplorerPage },
    config,
  }) => {
    await profilingStorageExplorerPage.gotoWithTimeRange(rangeFrom, rangeTo);

    await profilingStorageExplorerPage.page.getByTestId('storageExplorer_dataBreakdownTab').click();
    await expect(profilingStorageExplorerPage.page.getByText('Indices breakdown')).toBeVisible();

    const indexData = [
      { indexName: 'stackframes', docSize: '7,616' },
      { indexName: 'stacktraces', docSize: '2,217' },
      { indexName: 'executables', docSize: '85' },
      { indexName: 'metrics', docSize: '0' },
      { indexName: 'events', docSize: '3,242' },
    ];

    // eslint-disable-next-line playwright/no-conditional-in-test
    const expectedData = config.isCloud
      ? indexData.map((data) => ({
          ...data,
          docSize: (parseInt(data.docSize.replace(/,/g, ''), 10) * 2).toLocaleString(),
        }))
      : indexData;

    // Cloud ECH data
    // TODO check why it is different: https://github.com/elastic/kibana/issues/241822
    // const indexData = [
    //   { indexName: 'stackframes', docSize: '15,232' },
    //   { indexName: 'stacktraces', docSize: '4,434' },
    //   { indexName: 'executables', docSize: '170' },
    //   { indexName: 'metrics', docSize: '0' },
    //   { indexName: 'events', docSize: '6,484' },
    // ];
    for (const { indexName, docSize } of expectedData) {
      await expect(
        profilingStorageExplorerPage.page.getByTestId(`${indexName}_docSize`)
      ).toContainText(docSize);
    }
  });
});

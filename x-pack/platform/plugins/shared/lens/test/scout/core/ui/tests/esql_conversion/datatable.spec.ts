/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/ui';
import {
  convertToEsqlViaModal,
  openInlineEditorAndWaitVisible,
  test,
  testData,
} from '../../fixtures';

test.describe('Lens Convert to ES|QL datatable', { tag: '@local-stateful-classic' }, () => {
  test.beforeAll(async ({ esArchiver, kbnClient, uiSettings, apiServices }) => {
    await apiServices.core.settings({
      'feature_flags.overrides': {
        'lens.enable_esql_conversion': true,
      },
    });

    await esArchiver.loadIfNeeded(testData.ES_ARCHIVE_PATHS.LOGSTASH);
    await kbnClient.importExport.load(testData.KBN_ARCHIVE_PATHS.ESQL_CONVERSION_DASHBOARD);
    await uiSettings.set({
      defaultIndex: testData.DATA_VIEW_ID.LOGSTASH,
      'dateFormat:tz': 'UTC',
      'timepicker:timeDefaults': `{ "from": "${testData.LOGSTASH_IN_RANGE_DATES.from}", "to": "${testData.LOGSTASH_IN_RANGE_DATES.to}"}`,
    });
  });

  test.beforeEach(async ({ browserAuth, pageObjects }) => {
    await browserAuth.loginAsPrivilegedUser();
    const { dashboard } = pageObjects;

    await dashboard.openDashboardWithIdInEditMode(testData.ESQL_CONVERSION_DASHBOARD_ID);
    await dashboard.waitForPanelsToLoad(5);
  });

  test.afterAll(async ({ kbnClient, uiSettings, apiServices }) => {
    await uiSettings.unset('defaultIndex', 'dateFormat:tz', 'timepicker:timeDefaults');
    await kbnClient.savedObjects.cleanStandardList();
    await apiServices.core.settings({
      'feature_flags.overrides': {
        'lens.enable_esql_conversion': null,
      },
    });
  });

  test('keeps row-then-metrics order and Rows/Metrics grouping after conversion', async ({
    pageObjects,
    page,
  }) => {
    const { lens } = pageObjects;
    const panelId = testData.ESQL_CONVERSION_PANEL_IDS.DATATABLE;

    await openInlineEditorAndWaitVisible(pageObjects, panelId);

    await test.step('assert form-based headers and dimension groups before convert', async () => {
      await expect.poll(() => lens.datatable.getHeaderText(0)).toContain('geo.src');
      await expect.poll(() => lens.datatable.getHeaderText(1)).toBe('Average of bytes');
      await expect.poll(() => lens.datatable.getHeaderText(2)).toBe('Maximum of bytes');
      await expect.poll(() => lens.datatable.getHeaderText(3)).toBe('Minimum of bytes');
      await expect.poll(() => lens.datatable.getHeaderText(4)).toBe('Median of bytes');

      await expect(lens.dimensions.getDimensionTriggersLocator('lnsDatatable_rows')).toHaveText(
        /geo\.src/
      );
      await expect(lens.dimensions.getDimensionTriggersLocator('lnsDatatable_metrics')).toHaveText([
        'Average of bytes',
        'Maximum of bytes',
        'Minimum of bytes',
        'Median of bytes',
      ]);
    });

    await convertToEsqlViaModal({ pageObjects, page });

    await test.step('assert converted headers stay row then metrics', async () => {
      await expect.poll(() => lens.datatable.getHeaderText(0)).toContain('geo.src');
      await expect.poll(() => lens.datatable.getHeaderText(1)).toBe('Average of bytes');
      await expect.poll(() => lens.datatable.getHeaderText(2)).toBe('Maximum of bytes');
      await expect.poll(() => lens.datatable.getHeaderText(3)).toBe('Minimum of bytes');
      await expect.poll(() => lens.datatable.getHeaderText(4)).toBe('Median of bytes');
    });

    await test.step('assert Rows vs Metrics grouping after convert', async () => {
      await expect(lens.dimensions.getDimensionTriggersLocator('lnsDatatable_rows')).toHaveText(
        /geo\.src/
      );
      await expect(lens.dimensions.getDimensionTriggersLocator('lnsDatatable_rows')).toHaveCount(1);
      await expect(lens.dimensions.getDimensionTriggersLocator('lnsDatatable_metrics')).toHaveText([
        'Average of bytes',
        'Maximum of bytes',
        'Minimum of bytes',
        'Median of bytes',
      ]);
    });
  });
});

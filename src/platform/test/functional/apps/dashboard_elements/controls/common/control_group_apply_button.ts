/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import expect from '@kbn/expect';

import type { FtrProviderContext } from '../../../../ftr_provider_context';

export default function ({ getService, getPageObjects }: FtrProviderContext) {
  const pieChart = getService('pieChart');
  const elasticChart = getService('elasticChart');
  const queryBar = getService('queryBar');

  const { dashboard, header, dashboardControls } = getPageObjects([
    'dashboardControls',
    'dashboard',
    'header',
  ]);

  /**
   * Purpose: Verify control group apply button
   *
   * Migration: Ingestigate if this can be moved to control group RTL test - otherise migrate to scout
   */
  describe('Dashboard control group apply button', () => {
    const optionsListId = '41827e70-5285-4d44-8375-4c498449b9a7';

    before(async () => {
      await dashboard.navigateToApp();
      await dashboard.loadDashboardInEditMode('Test Control Group Apply Button');
      await elasticChart.setNewChartUiDebugFlag();
      // charts only expose their debug state once they render with the flag set
      await queryBar.submitQuery();
      await dashboard.waitForRenderComplete();
    });

    describe('options list selections', () => {
      it('making selection enables apply button', async () => {
        await dashboardControls.optionsListOpenPopover(optionsListId);
        await dashboardControls.optionsListPopoverSelectOption('cat');
        await dashboardControls.optionsListEnsurePopoverIsClosed(optionsListId);
        await header.waitUntilLoadingHasFinished();
        await queryBar.verifyQueryUpdateButtonEnabled();
      });

      it('waits to apply filters until button is pressed', async () => {
        expect(await pieChart.getPieSliceCount()).to.be(5);

        await queryBar.clickQuerySubmitButton();
        await header.waitUntilLoadingHasFinished();
        await dashboard.waitForRenderComplete();

        await dashboard.ensureHasUnsavedChangesNotification({ retry: true });
        expect(await pieChart.getPieSliceCount()).to.be(4);
      });

      it('hitting dashboard resets selections + unapplies filters', async () => {
        await dashboardControls.optionsListOpenPopover(optionsListId);
        await dashboardControls.optionsListPopoverSelectOption('dog');
        await dashboardControls.optionsListEnsurePopoverIsClosed(optionsListId);
        await header.waitUntilLoadingHasFinished();
        await queryBar.verifyQueryUpdateButtonEnabled();

        await dashboard.clickDiscardChanges();
        await header.waitUntilLoadingHasFinished();
        await dashboard.waitForRenderComplete();

        await dashboard.ensureMissingUnsavedChangesNotification({ retry: true });
        expect(await pieChart.getPieSliceCount()).to.be(5);
        expect(await dashboardControls.optionsListGetSelectionsString(optionsListId)).to.be('Any');
      });
    });
  });
}

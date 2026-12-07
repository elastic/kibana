/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { RANGE_SLIDER_CONTROL } from '@kbn/controls-constants';
import expect from '@kbn/expect';

import type { FtrProviderContext } from '../../../../ftr_provider_context';

export default function ({ getService, getPageObjects }: FtrProviderContext) {
  const esArchiver = getService('esArchiver');
  const security = getService('security');
  const queryBar = getService('queryBar');
  const filterBar = getService('filterBar');
  const kibanaServer = getService('kibanaServer');
  const browser = getService('browser');
  const { dashboardControls, common, dashboard, header } = getPageObjects([
    'dashboardControls',
    'dashboard',
    'common',
    'header',
  ]);

  const DASHBOARD_NAME = 'Test Range Slider Control';

  /**
   * Purpose: Range slider smoke test
   *
   * Migration: Migrate to scout
   */
  describe('Range Slider Control', () => {
    before(async () => {
      await security.testUser.setRoles([
        'kibana_admin',
        'kibana_sample_admin',
        'test_logstash_reader',
      ]);
      // disable the invalid selection warning toast
      await browser.setLocalStorageItem('controls:showInvalidSelectionWarning', 'false');

      await esArchiver.load(
        'src/platform/test/functional/fixtures/es_archiver/kibana_sample_data_flights'
      );
      await kibanaServer.importExport.load(
        'src/platform/test/functional/fixtures/kbn_archiver/dashboard/current/kibana'
      );
      await kibanaServer.importExport.load(
        'src/platform/test/functional/fixtures/kbn_archiver/kibana_sample_data_flights_index_pattern'
      );
      await kibanaServer.uiSettings.replace({
        defaultIndex: '0bf35f60-3dc9-11e8-8660-4d65aa086b3c',
      });
      await common.setTime({
        from: 'Oct 22, 2018 @ 00:00:00.000',
        to: 'Dec 3, 2018 @ 00:00:00.000',
      });
      await dashboard.navigateToApp();
      await dashboard.preserveCrossAppState();
      await dashboard.gotoDashboardLandingPage();
      await dashboard.clickNewDashboard();
      await dashboard.saveDashboard(DASHBOARD_NAME, {
        exitFromEditMode: false,
        saveAsNew: true,
      });
    });

    after(async () => {
      await dashboardControls.clearAllControls();
      await kibanaServer.importExport.unload(
        'src/platform/test/functional/fixtures/kbn_archiver/kibana_sample_data_flights_index_pattern'
      );
      await esArchiver.unload(
        'src/platform/test/functional/fixtures/es_archiver/kibana_sample_data_flights'
      );
      await kibanaServer.uiSettings.unset('defaultIndex');
      await common.unsetTime();
      await security.testUser.restoreDefaults();
    });

    describe('create and edit', () => {
      it('can create a new range slider control from a blank state', async () => {
        await dashboardControls.createControl({
          controlType: RANGE_SLIDER_CONTROL,
          dataViewTitle: 'logstash-*',
          fieldName: 'bytes',
          additionalSettings: { step: 10 },
        });
        expect(await dashboardControls.getControlsCount()).to.be(1);
        await dashboard.clearUnsavedChanges();
      });

      it('can add a second range list control with a non-default data view', async () => {
        await dashboardControls.createControl({
          controlType: RANGE_SLIDER_CONTROL,
          dataViewTitle: 'kibana_sample_data_flights',
          fieldName: 'AvgTicketPrice',
          additionalSettings: { step: 100 },
        });
        expect(await dashboardControls.getControlsCount()).to.be(2);
        const secondId = (await dashboardControls.getAllControlIds())[1];
        await dashboardControls.validateRange('placeholder', secondId, '100', '1200');

        await dashboardControls.rangeSliderSetLowerBound(secondId, '200');
        await dashboardControls.rangeSliderSetUpperBound(secondId, '1000');
        await dashboardControls.validateRange('value', secondId, '200', '1000');

        // data views should be properly propagated from the control group to the dashboard
        expect(await filterBar.getIndexPatterns()).to.be('logstash-*,kibana_sample_data_flights');
        await dashboard.clearUnsavedChanges();
      });

      it('applies filter from the first control on the second control', async () => {
        const [firstId, secondId] = await dashboardControls.getAllControlIds();
        // move the first control to the data view of the second, so that its range applies to it
        await dashboardControls.editExistingControl(firstId);
        await dashboardControls.controlsEditorSetDataView('kibana_sample_data_flights');
        await dashboardControls.controlsEditorSetfield('dayOfWeek');
        await dashboardControls.controlsEditorSetControlType(RANGE_SLIDER_CONTROL);
        await dashboardControls.controlEditorSave();
        await dashboardControls.rangeSliderWaitForLoading(firstId);

        await dashboardControls.rangeSliderSetLowerBound(firstId, '1');
        await dashboardControls.rangeSliderSetUpperBound(firstId, '2');
        await dashboardControls.rangeSliderWaitForLoading(firstId);
        await dashboardControls.rangeSliderWaitForLoading(secondId);
        await dashboardControls.validateRange('placeholder', secondId, '100', '1000');
        await dashboard.clearUnsavedChanges();
      });
    });

    describe('interaction', () => {
      it('Malformed query throws an error', async () => {
        await queryBar.setQuery('AvgTicketPrice <= 300 error');
        await queryBar.submitQuery();
        await header.waitUntilLoadingHasFinished();
        const firstId = (await dashboardControls.getAllControlIds())[0];
        await dashboardControls.checkForControlErrorStatus(firstId, true);
      });

      it('Can recover from malformed query error', async () => {
        await queryBar.setQuery('AvgTicketPrice <= 300');
        await queryBar.submitQuery();
        await header.waitUntilLoadingHasFinished();
        const firstId = (await dashboardControls.getAllControlIds())[0];
        await dashboardControls.checkForControlErrorStatus(firstId, false);
      });

      it('Applies dashboard query to range slider control', async () => {
        const ticketPriceId = (await dashboardControls.getAllControlIds())[1];
        await dashboardControls.rangeSliderWaitForLoading(ticketPriceId);
        await dashboardControls.validateRange('placeholder', ticketPriceId, '100', '300');
        await queryBar.setQuery('');
        await queryBar.submitQuery();
      });
    });
  });
}

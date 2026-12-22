/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { findImportedSavedObjectId, spaceTest, tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import {
  CONTROLS_DASHBOARD_ARCHIVE,
  FLIGHTS_DATA_VIEW_TITLE,
  FLIGHTS_TIME_FIELD,
  FLIGHTS_TIME_RANGE,
} from '../constants';

// Has a time slider and a saved search panel on the logstash-* data view
const SAVED_SEARCH_DASHBOARD_TITLE = 'timeslider and saved search';

let emptyDashboardId = '';
let rangeSliderDashboardId = '';
let savedSearchDashboardId = '';

spaceTest.describe('Controls - time slider', { tag: tags.stateful.classic }, () => {
  spaceTest.beforeAll(async ({ apiServices, scoutSpace }) => {
    const imported = await scoutSpace.savedObjects.load(CONTROLS_DASHBOARD_ARCHIVE);
    savedSearchDashboardId = findImportedSavedObjectId(
      imported,
      'dashboard',
      SAVED_SEARCH_DASHBOARD_TITLE
    );

    const { data: flightsDataView } = await apiServices.dataViews.create({
      title: FLIGHTS_DATA_VIEW_TITLE,
      timeFieldName: FLIGHTS_TIME_FIELD,
      spaceId: scoutSpace.id,
    });
    emptyDashboardId = await apiServices.dashboard.create(
      { title: 'Time slider: empty', time_range: FLIGHTS_TIME_RANGE, panels: [] },
      scoutSpace.id
    );
    rangeSliderDashboardId = await apiServices.dashboard.create(
      {
        title: 'Time slider: range slider',
        time_range: FLIGHTS_TIME_RANGE,
        pinned_panels: [
          {
            type: 'range_slider_control',
            config: { data_view_id: flightsDataView.id, field_name: 'AvgTicketPrice' },
          },
        ],
        panels: [],
      },
      scoutSpace.id
    );
  });

  spaceTest.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginAsPrivilegedUser();
  });

  spaceTest.afterAll(async ({ scoutSpace }) => {
    await scoutSpace.uiSettings.unset('defaultIndex');
    await scoutSpace.savedObjects.cleanStandardList();
  });

  spaceTest('can add a time slider to a blank dashboard', async ({ pageObjects }) => {
    const { controls, dashboard } = pageObjects;

    await dashboard.openDashboardWithIdInEditMode(emptyDashboardId);
    await expect(controls.frames).toHaveCount(0);

    await dashboard.addNewPanel('Time slider');
    await expect(controls.frames).toHaveCount(1);
  });

  spaceTest('a new time slider filters the other controls', async ({ pageObjects }) => {
    const { controls, dashboard } = pageObjects;
    const { rangeSlider, timeSlider } = controls;

    await dashboard.openDashboardWithIdInEditMode(rangeSliderDashboardId);
    await expect(controls.frames).toHaveCount(1);
    const ticketPriceId = await controls.getOnlyControlId();
    const lowerBound = rangeSlider.getLowerBoundInput(ticketPriceId);
    const upperBound = rangeSlider.getUpperBoundInput(ticketPriceId);

    await spaceTest.step('add a time slider from the add panel flyout', async () => {
      await dashboard.addNewPanel('Time slider');

      await expect(controls.frames).toHaveCount(2);
      // the new time slider spans the whole time range, so it does not filter anything yet
      await expect(lowerBound).toHaveAttribute('placeholder', '100');
      await expect(upperBound).toHaveAttribute('placeholder', '1200');
    });

    await spaceTest.step('the time slice narrows the range of the range slider', async () => {
      await timeSlider.goToNextTimeSlice();
      // the open popover would cover the controls
      await timeSlider.closePopover();

      await expect(lowerBound).toHaveAttribute('placeholder', '101');
      await expect(upperBound).toHaveAttribute('placeholder', '1000');
    });
  });

  spaceTest('the time slice filters a saved search panel', async ({ page, pageObjects }) => {
    const { controls, dashboard } = pageObjects;
    const documentCount = page.testSubj.locator('savedSearchTotalDocuments');

    await dashboard.openDashboardWithId(savedSearchDashboardId);

    await spaceTest.step(
      'without a time slice, the panel covers the whole time range',
      async () => {
        await expect(documentCount).toHaveText('14,005 documents');
      }
    );

    await spaceTest.step('with a time slice, the panel covers that slice only', async () => {
      // the first slice is a partial slice that has no data
      await controls.timeSlider.goToNextTimeSlice();
      await controls.timeSlider.goToNextTimeSlice();
      // the open popover would cover the panel
      await controls.timeSlider.closePopover();

      await expect(documentCount).toHaveText('16 documents');
    });
  });
});

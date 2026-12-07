/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutTestFixtures } from '@kbn/scout';
import { spaceTest, tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import {
  FLIGHTS_DATA_VIEW_TITLE,
  FLIGHTS_TIME_FIELD,
  LOGSTASH_DATA_VIEW_TITLE,
} from '../constants';

const IGNORE_FILTER_SETTING = 'courier:ignoreFilterIfFieldNotInIndex';

// Covers the flights documents and the 2018 documents of the logstash-* archive
const TIME_RANGE = { from: '2018-04-10T00:00:00.000Z', to: '2018-11-15T00:00:00.000Z' };

let dashboardId = '';

/**
 * Opens the dashboard and adds a filter on a field that only the flights data view has. Returns
 * the ids of the two controls that are built on the logstash-* data view.
 */
const openDashboardWithFlightsFilter = async ({
  controls,
  dashboard,
  filterBar,
}: ScoutTestFixtures['pageObjects']) => {
  await dashboard.openDashboardWithId(dashboardId);
  await expect(controls.frames).toHaveCount(4);
  await filterBar.addFilter({
    dataView: FLIGHTS_DATA_VIEW_TITLE,
    field: 'Carrier',
    operator: 'is',
    value: 'Kibana Airlines',
  });

  const [, , osControlId, bytesControlId] = await controls.getControlIds();
  return { osControlId, bytesControlId };
};

// Focus: whether a filter on a field of one data view reaches the controls of another data view,
// which the courier:ignoreFilterIfFieldNotInIndex advanced setting decides
spaceTest.describe(
  'Controls - filters across multiple data views',
  { tag: tags.stateful.classic },
  () => {
    spaceTest.beforeAll(async ({ apiServices, scoutSpace }) => {
      const { data: flightsDataView } = await apiServices.dataViews.create({
        title: FLIGHTS_DATA_VIEW_TITLE,
        timeFieldName: FLIGHTS_TIME_FIELD,
        spaceId: scoutSpace.id,
      });
      const { data: logstashDataView } = await apiServices.dataViews.create({
        title: LOGSTASH_DATA_VIEW_TITLE,
        timeFieldName: '@timestamp',
        spaceId: scoutSpace.id,
      });

      dashboardId = await apiServices.dashboard.create(
        {
          title: 'Controls with multiple data views',
          time_range: TIME_RANGE,
          pinned_panels: [
            {
              type: 'options_list_control',
              config: { data_view_id: flightsDataView.id, field_name: 'Carrier' },
            },
            {
              type: 'range_slider_control',
              config: { data_view_id: flightsDataView.id, field_name: 'AvgTicketPrice' },
            },
            {
              type: 'options_list_control',
              config: { data_view_id: logstashDataView.id, field_name: 'machine.os.raw' },
            },
            {
              type: 'range_slider_control',
              config: { data_view_id: logstashDataView.id, field_name: 'bytes' },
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
      await scoutSpace.uiSettings.unset(IGNORE_FILTER_SETTING, 'defaultIndex');
      await scoutSpace.savedObjects.cleanStandardList();
    });

    spaceTest(
      'ignores a filter on a field that the data view of the control does not have',
      async ({ pageObjects, scoutSpace }) => {
        const { controls } = pageObjects;
        await scoutSpace.uiSettings.set({ [IGNORE_FILTER_SETTING]: true });
        const { osControlId, bytesControlId } = await openDashboardWithFlightsFilter(pageObjects);

        // the logstash-* controls still see all of their documents
        await expect(controls.rangeSlider.getLowerBoundInput(bytesControlId)).toHaveAttribute(
          'placeholder',
          '0'
        );
        await expect(controls.rangeSlider.getUpperBoundInput(bytesControlId)).toHaveAttribute(
          'placeholder',
          '19979'
        );
        await controls.optionsList.openPopover(osControlId);
        await expect(controls.optionsList.cardinalityLabel).toHaveText('5 options');
      }
    );

    spaceTest(
      'applies a filter on a field that the data view of the control does not have',
      async ({ pageObjects, scoutSpace }) => {
        const { controls } = pageObjects;
        await scoutSpace.uiSettings.set({ [IGNORE_FILTER_SETTING]: false });
        const { osControlId, bytesControlId } = await openDashboardWithFlightsFilter(pageObjects);

        // no logstash-* document can match the filter, so its controls have nothing to offer
        await expect(controls.rangeSlider.getLowerBoundInput(bytesControlId)).toHaveAttribute(
          'placeholder',
          '-Infinity'
        );
        await expect(controls.rangeSlider.getUpperBoundInput(bytesControlId)).toHaveAttribute(
          'placeholder',
          'Infinity'
        );
        await controls.optionsList.openPopover(osControlId);
        await expect(controls.optionsList.cardinalityLabel).toHaveText('0 options');
      }
    );
  }
);

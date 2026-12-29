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

type FilterSource = 'filterBar' | 'control';

/**
 * Opens the dashboard and filters on a field that only the flights data view has, either with a
 * filter bar filter or by selecting an option in the flights control.
 * Returns the IDs of the two controls that are built on the logstash-* data view
 */
const openDashboardWithFlightsFilter = async (
  { controls, dashboard, filterBar }: ScoutTestFixtures['pageObjects'],
  source: FilterSource
) => {
  await dashboard.openDashboardWithId(dashboardId);
  await expect(controls.frames).toHaveCount(4);
  const [carrierControlId, ticketPriceControlId, osControlId, bytesControlId] =
    await controls.getControlIds();

  if (source === 'filterBar') {
    await filterBar.addFilter({
      dataView: FLIGHTS_DATA_VIEW_TITLE,
      field: 'Carrier',
      operator: 'is',
      value: 'Kibana Airlines',
    });
  } else {
    await controls.optionsList.openPopover(carrierControlId);
    await controls.optionsList.selectOption('Kibana Airlines', { search: false });
    await controls.optionsList.ensurePopoverIsClosed();
  }

  // Wait for the filter to reach the flights controls, so that the assertions on the logstash-*
  // controls and panel cannot pass on the render from before the filter was applied
  await expect(controls.rangeSlider.getLowerBoundInput(ticketPriceControlId)).toHaveAttribute(
    'placeholder',
    '100'
  );
  await expect(controls.rangeSlider.getUpperBoundInput(ticketPriceControlId)).toHaveAttribute(
    'placeholder',
    '1196'
  );
  if (source === 'filterBar') {
    // a control does not filter itself, so only a filter bar filter narrows the Carrier options
    await controls.optionsList.openPopover(carrierControlId);
    await expect(controls.optionsList.cardinalityLabel).toHaveText('1 option');
    await controls.optionsList.ensurePopoverIsClosed();
  }

  return { osControlId, bytesControlId };
};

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
          panels: [
            {
              type: 'discover_session',
              grid: { x: 0, y: 0, w: 24, h: 15 },
              config: {
                title: 'logstash hits',
                tabs: [
                  {
                    data_source: { type: 'data_view_reference', ref_id: logstashDataView.id },
                    query: { language: 'kql', expression: '' },
                    filters: [],
                    sort: [{ name: '@timestamp', direction: 'desc' }],
                  },
                ],
              },
            },
          ],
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

    const SCENARIOS: Array<{ source: FilterSource; label: string }> = [
      { source: 'filterBar', label: 'a filter bar filter' },
      { source: 'control', label: 'a control filter' },
    ];

    for (const { source, label } of SCENARIOS) {
      spaceTest(
        `ignores ${label} on a field that the data view of the control or panel does not have`,
        async ({ page, pageObjects, scoutSpace }) => {
          const { controls } = pageObjects;
          await scoutSpace.uiSettings.set({ [IGNORE_FILTER_SETTING]: true });
          const { osControlId, bytesControlId } = await openDashboardWithFlightsFilter(
            pageObjects,
            source
          );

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
          await controls.optionsList.ensurePopoverIsClosed();

          // and so does the logstash-* panel
          await expect(page.testSubj.locator('embeddedSavedSearchDocTable')).not.toHaveText(
            'No results found'
          );
          await expect
            .poll(() => pageObjects.dashboard.getSavedSearchRowCount())
            .toBeGreaterThan(0);
        }
      );

      spaceTest(
        `applies ${label} on a field that the data view of the control or panel does not have`,
        async ({ page, pageObjects, scoutSpace }) => {
          const { controls } = pageObjects;
          await scoutSpace.uiSettings.set({ [IGNORE_FILTER_SETTING]: false });
          const { osControlId, bytesControlId } = await openDashboardWithFlightsFilter(
            pageObjects,
            source
          );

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
          await controls.optionsList.ensurePopoverIsClosed();

          // and neither does the logstash-* panel
          await expect(page.testSubj.locator('embeddedSavedSearchDocTable')).toHaveText(
            'No results found'
          );
        }
      );
    }
  }
);

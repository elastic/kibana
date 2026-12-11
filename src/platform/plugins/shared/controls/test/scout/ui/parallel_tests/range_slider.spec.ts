/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { spaceTest, tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import {
  FLIGHTS_DATA_VIEW_TITLE,
  FLIGHTS_TIME_FIELD,
  FLIGHTS_TIME_RANGE,
  LOGSTASH_DATA_VIEW_TITLE,
} from '../constants';

const RANGE_SLIDER_CONTROL = 'range_slider_control';

let emptyDashboardId = '';
let ticketPriceDashboardId = '';

// Focus: creating range slider controls in the editor, and how a range slider follows the other
// filters of the dashboard
spaceTest.describe('Controls - range slider', { tag: tags.stateful.classic }, () => {
  spaceTest.beforeAll(async ({ apiServices, scoutSpace }) => {
    const { data: flightsDataView } = await apiServices.dataViews.create({
      title: FLIGHTS_DATA_VIEW_TITLE,
      timeFieldName: FLIGHTS_TIME_FIELD,
      spaceId: scoutSpace.id,
    });
    await apiServices.dataViews.create({
      title: LOGSTASH_DATA_VIEW_TITLE,
      timeFieldName: '@timestamp',
      spaceId: scoutSpace.id,
    });

    emptyDashboardId = await apiServices.dashboard.create(
      { title: 'Range slider: empty', time_range: FLIGHTS_TIME_RANGE, panels: [] },
      scoutSpace.id
    );
    ticketPriceDashboardId = await apiServices.dashboard.create(
      {
        title: 'Range slider: ticket price',
        time_range: FLIGHTS_TIME_RANGE,
        pinned_panels: [
          {
            type: RANGE_SLIDER_CONTROL,
            config: { data_view_id: flightsDataView.id, field_name: 'AvgTicketPrice', step: 100 },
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

  spaceTest('creates range sliders that filter each other', async ({ pageObjects }) => {
    const { controls, dashboard, filterBar } = pageObjects;
    const { editor, rangeSlider } = controls;

    const fillEditor = async (dataView: string, field: string) => {
      await editor.openDataViewPicker();
      await editor.selectDataView(dataView);
      await editor.selectField(field);
      await editor.selectControlType(RANGE_SLIDER_CONTROL);
    };

    const createRangeSlider = async (dataView: string, field: string, step: number) => {
      await dashboard.addNewPanel('Control');
      await editor.waitForOpen();
      await fillEditor(dataView, field);
      await editor.setRangeSliderStep(step);
      await editor.save();
    };

    await dashboard.openDashboardWithIdInEditMode(emptyDashboardId);

    await spaceTest.step('create a range slider on an empty dashboard', async () => {
      await createRangeSlider(LOGSTASH_DATA_VIEW_TITLE, 'bytes', 10);

      await expect(controls.frames).toHaveCount(1);
      await expect(controls.frames.filter({ hasText: 'bytes' })).toBeVisible();
    });

    await spaceTest.step('create a second range slider on another data view', async () => {
      await createRangeSlider(FLIGHTS_DATA_VIEW_TITLE, 'AvgTicketPrice', 100);

      await expect(controls.frames).toHaveCount(2);
      const [, ticketPriceId] = await controls.getControlIds();
      const lowerBound = rangeSlider.getLowerBoundInput(ticketPriceId);
      const upperBound = rangeSlider.getUpperBoundInput(ticketPriceId);
      // with nothing selected, the placeholders show the range of the field
      await expect(lowerBound).toHaveAttribute('placeholder', '100');
      await expect(upperBound).toHaveAttribute('placeholder', '1200');

      await rangeSlider.setRange(ticketPriceId, '200', '1000');

      await expect(lowerBound).toHaveValue('200');
      await expect(upperBound).toHaveValue('1000');

      // the data views of the controls propagate to the dashboard filter bar
      expect(await filterBar.getFilterEditorDataViews()).toStrictEqual([
        LOGSTASH_DATA_VIEW_TITLE,
        FLIGHTS_DATA_VIEW_TITLE,
      ]);
    });

    await spaceTest.step('the range of one control narrows the range of the other', async () => {
      const [bytesId] = await controls.getControlIds();
      // move the first control to the data view of the second, so that its range applies to it
      await controls.edit(bytesId);
      await fillEditor(FLIGHTS_DATA_VIEW_TITLE, 'dayOfWeek');
      await editor.save();
      await expect(controls.frames.filter({ hasText: 'dayOfWeek' })).toBeVisible();
      const [dayOfWeekId, ticketPriceId] = await controls.getControlIds();

      await rangeSlider.setRange(dayOfWeekId, '1', '2');

      await expect(rangeSlider.getLowerBoundInput(ticketPriceId)).toHaveAttribute(
        'placeholder',
        '100'
      );
      await expect(rangeSlider.getUpperBoundInput(ticketPriceId)).toHaveAttribute(
        'placeholder',
        '1000'
      );
    });
  });

  spaceTest('selects a range on the step interval using arrow keys', async ({ pageObjects }) => {
    const { controls, dashboard } = pageObjects;
    const { rangeSlider } = controls;

    await dashboard.openDashboardWithId(ticketPriceDashboardId);
    await expect(controls.frames).toHaveCount(1);
    const ticketPriceId = await controls.getOnlyControlId();
    const lowerBound = rangeSlider.getLowerBoundInput(ticketPriceId);
    const upperBound = rangeSlider.getUpperBoundInput(ticketPriceId);

    await spaceTest.step('the lower bound moves up and down by the step', async () => {
      await lowerBound.click();
      await lowerBound.press('ArrowUp');
      await lowerBound.press('ArrowUp');
      await expect(lowerBound).toHaveValue('200');

      await lowerBound.press('ArrowDown');
      await expect(lowerBound).toHaveValue('100');
    });

    await spaceTest.step('the upper bound moves up and down by the step', async () => {
      await upperBound.fill('800');
      await upperBound.press('Enter');
      await expect(upperBound).toHaveValue('800');

      await upperBound.press('ArrowUp');
      await expect(upperBound).toHaveValue('900');

      await upperBound.press('ArrowDown');
      await expect(upperBound).toHaveValue('800');
      await expect(lowerBound).toHaveValue('100');
    });
  });

  spaceTest('follows the dashboard query', async ({ pageObjects }) => {
    const { controls, dashboard, queryBar } = pageObjects;

    await dashboard.openDashboardWithId(ticketPriceDashboardId);
    await expect(controls.frames).toHaveCount(1);
    const ticketPriceId = await controls.getOnlyControlId();

    await spaceTest.step('a malformed query puts the control in an error state', async () => {
      await queryBar.setQuery('AvgTicketPrice <= 300 error');
      await queryBar.submitQuery();

      await expect(controls.getErrorLocator(ticketPriceId)).toBeVisible();
    });

    await spaceTest.step('the control recovers once the query is valid', async () => {
      await queryBar.setQuery('AvgTicketPrice <= 300');
      await queryBar.submitQuery();

      await expect(controls.getErrorLocator(ticketPriceId)).toBeHidden();
    });

    await spaceTest.step('the query narrows the range of the control', async () => {
      await expect(controls.rangeSlider.getLowerBoundInput(ticketPriceId)).toHaveAttribute(
        'placeholder',
        '100'
      );
      await expect(controls.rangeSlider.getUpperBoundInput(ticketPriceId)).toHaveAttribute(
        'placeholder',
        '300'
      );
    });
  });
});

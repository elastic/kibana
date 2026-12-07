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
import { ANIMALS_DATA_VIEW_TITLE, ANIMALS_TIME_RANGE } from '../constants';

const CUSTOM_TITLE = 'Custom title';

// Each control type renders its own element, with the control id as the suffix of the test subject
const OPTIONS_LIST_SELECTOR = '[data-test-subj^="optionsList-control-"]';
const RANGE_SLIDER_SELECTOR = '[data-test-subj^="range-slider-control-"]';

let dashboardId = '';

// Focus: changing the field and type of a control in the editor replaces the control in place
spaceTest.describe('Controls - replace a control', { tag: tags.stateful.classic }, () => {
  spaceTest.beforeAll(async ({ apiServices, scoutSpace }) => {
    const { data: dataView } = await apiServices.dataViews.create({
      title: ANIMALS_DATA_VIEW_TITLE,
      timeFieldName: '@timestamp',
      spaceId: scoutSpace.id,
    });

    dashboardId = await apiServices.dashboard.create(
      {
        title: 'Replace controls',
        time_range: ANIMALS_TIME_RANGE,
        pinned_panels: [
          {
            type: 'options_list_control',
            config: { title: CUSTOM_TITLE, data_view_id: dataView.id, field_name: 'sound.keyword' },
          },
          {
            type: 'range_slider_control',
            config: { data_view_id: dataView.id, field_name: 'weightLbs' },
          },
        ],
        panels: [],
      },
      scoutSpace.id
    );
  });

  spaceTest.beforeEach(async ({ browserAuth, pageObjects }) => {
    await browserAuth.loginAsPrivilegedUser();
    await pageObjects.dashboard.openDashboardWithIdInEditMode(dashboardId);
    await expect(pageObjects.controls.frames).toHaveCount(2);
  });

  spaceTest.afterAll(async ({ scoutSpace }) => {
    await scoutSpace.uiSettings.unset('defaultIndex');
    await scoutSpace.savedObjects.cleanStandardList();
  });

  spaceTest('options list with a custom title becomes a range slider', async ({ pageObjects }) => {
    const { controls } = pageObjects;
    const [optionsListId] = await controls.getControlIds();

    await controls.edit(optionsListId);
    await controls.editor.selectField('weightLbs');
    await controls.editor.selectControlType('range_slider_control');
    await controls.editor.save();

    // the control keeps its custom title and its place, but is now a range slider
    const replacedControl = controls.frames.filter({ hasText: CUSTOM_TITLE });
    await expect(replacedControl.locator(RANGE_SLIDER_SELECTOR)).toBeVisible();
    await expect(replacedControl.locator(OPTIONS_LIST_SELECTOR)).toBeHidden();
    await expect(controls.frames).toHaveCount(2);
  });

  spaceTest(
    'range slider becomes an options list with the default title',
    async ({ pageObjects }) => {
      const { controls } = pageObjects;
      const [, rangeSliderId] = await controls.getControlIds();

      await controls.edit(rangeSliderId);
      await controls.editor.selectField('sound.keyword');
      await controls.editor.selectControlType('options_list_control');
      await controls.editor.save();

      // without a custom title, the control is titled with its new field
      const replacedControl = controls.frames.filter({ hasText: 'sound.keyword' });
      await expect(replacedControl.locator(OPTIONS_LIST_SELECTOR)).toBeVisible();
      await expect(replacedControl.locator(RANGE_SLIDER_SELECTOR)).toBeHidden();
      await expect(controls.frames).toHaveCount(2);
    }
  );
});

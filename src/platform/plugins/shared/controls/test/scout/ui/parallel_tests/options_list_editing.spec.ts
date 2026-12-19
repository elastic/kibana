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
  ANIMALS_DATA_VIEW_TITLE,
  ANIMALS_TIME_RANGE,
  LOGSTASH_DATA_VIEW_TITLE,
} from '../constants';

// What the editor offers and checks is covered by unit tests: this test checks that editing an
// existing control in a dashboard has the expected effect on the control and its selections.

let dashboardId = '';

spaceTest.describe('Controls - editing an options list', { tag: tags.stateful.classic }, () => {
  spaceTest.beforeAll(async ({ apiServices, scoutSpace }) => {
    const { data: dataView } = await apiServices.dataViews.create({
      title: ANIMALS_DATA_VIEW_TITLE,
      timeFieldName: '@timestamp',
      spaceId: scoutSpace.id,
    });

    const { data: logstashDataView } = await apiServices.dataViews.create({
      title: LOGSTASH_DATA_VIEW_TITLE,
      timeFieldName: '@timestamp',
      spaceId: scoutSpace.id,
    });

    dashboardId = await apiServices.dashboard.create(
      {
        title: 'Editing an options list',
        time_range: ANIMALS_TIME_RANGE,
        pinned_panels: [
          {
            type: 'options_list_control' as const,
            config: {
              title: 'Animal sound',
              data_view_id: logstashDataView.id,
              field_name: 'machine.os.raw',
              selected_options: ['win xp'],
            },
          },
          {
            type: 'options_list_control' as const,
            config: {
              title: 'Animal',
              data_view_id: dataView.id,
              field_name: 'animal.keyword',
              selected_options: ['cat'],
            },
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
    await scoutSpace.savedObjects.cleanStandardList();
  });

  spaceTest('edits and deletes an existing control', async ({ pageObjects }) => {
    const { controls, dashboard, filterBar } = pageObjects;
    const { optionsList } = controls;

    await dashboard.openDashboardWithIdInEditMode(dashboardId);
    await expect(controls.frames).toHaveCount(2);
    const [soundId, animalId] = await controls.getControlIds();

    await expect(optionsList.getSelectionsLocator(soundId)).toHaveText('win xp', {
      useInnerText: true,
    });
    await expect(optionsList.getSelectionsLocator(animalId)).toHaveText('cat', {
      useInnerText: true,
    });

    await spaceTest.step('changing the data view and field clears the selections', async () => {
      // the dashboard uses two data views, so its filter editor offers a data view picker
      const dataViews = await filterBar.getFilterEditorDataViews();
      expect(dataViews.sort()).toStrictEqual([ANIMALS_DATA_VIEW_TITLE, LOGSTASH_DATA_VIEW_TITLE]);

      await controls.edit(soundId);
      await controls.editor.openDataViewPicker();
      await controls.editor.selectDataView(ANIMALS_DATA_VIEW_TITLE);
      await controls.editor.selectField('name.keyword');
      await controls.editor.save();

      await expect(controls.getFrame(soundId)).toBeVisible();
      await expect.poll(() => optionsList.getSelectionsString(soundId)).toBe('Any');

      // the dashboard now only uses one data view, so the filter editor no longer offers a picker
      await expect.poll(() => filterBar.hasFilterEditorDataViewPicker()).toBe(false);
    });

    await spaceTest.step('renaming a control keeps its selections', async () => {
      const newTitle = 'wow! Animals?';
      await controls.edit(animalId);
      await controls.editor.setTitle(newTitle);
      await controls.editor.save();

      await expect(controls.getFrame(animalId)).toContainText(newTitle);
      await expect(optionsList.getSelectionsLocator(animalId)).toHaveText('cat', {
        useInnerText: true,
      });
    });

    await spaceTest.step('deleting a control leaves the other one', async () => {
      await controls.remove(soundId);

      await expect(controls.frames).toHaveCount(1);
      await expect(controls.getFrame(animalId)).toBeVisible();
    });
  });
});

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
import { createMetricPanel, readMetricValue } from '../metric_panel';

// Document counts in the animals archive: all animals, and cats only
const ANIMALS_COUNT = 23;
const CATS_COUNT = 11;

let dashboardId = '';

spaceTest.describe('Dashboard apply filters', { tag: tags.stateful.classic }, () => {
  spaceTest.beforeAll(async ({ apiServices, scoutSpace }) => {
    const { data: dataView } = await apiServices.dataViews.create({
      title: 'animals-*',
      timeFieldName: '@timestamp',
      spaceId: scoutSpace.id,
    });

    dashboardId = await apiServices.dashboard.create(
      {
        title: 'Apply filters: animals',
        time_range: { from: '2018-01-01T00:00:00.000Z', to: '2018-04-13T00:00:00.000Z' },
        options: { auto_apply_filters: false },
        pinned_panels: [
          {
            type: 'options_list_control',
            config: { data_view_id: dataView.id, field_name: 'animal.keyword' },
          },
        ],
        panels: [createMetricPanel('animals-*')],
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

  spaceTest('control selections wait for the Update button', async ({ page, pageObjects }) => {
    const { controls, dashboard, queryBar } = pageObjects;

    // The dashboard has a single metric panel with a single tile
    const expectMetricValue = (value: number) =>
      expect.poll(() => readMetricValue(page)).toBe(value);

    await dashboard.openDashboardWithIdInEditMode(dashboardId);
    await expect(controls.frames).toHaveCount(1);
    const controlId = await controls.getOnlyControlId();
    await expectMetricValue(ANIMALS_COUNT);
    await expect(queryBar.submitButton).toHaveText('Refresh');

    await spaceTest.step('a selection turns the query button into "Update"', async () => {
      await controls.optionsList.openPopover(controlId);
      await controls.optionsList.selectOption('cat');
      await controls.optionsList.ensurePopoverIsClosed();

      await expect(queryBar.submitButton).toHaveText('Update');
      await expect(queryBar.submitButton).toBeEnabled();
    });

    await spaceTest.step('the selection is applied when "Update" is clicked', async () => {
      // the panel is not filtered yet
      expect(await readMetricValue(page)).toBe(ANIMALS_COUNT);

      await queryBar.submitQuery();

      await expectMetricValue(CATS_COUNT);
      await expect(dashboard.unsavedChangesIndicator).toBeVisible();
    });

    await spaceTest.step(
      'resetting the dashboard discards staged and applied selections',
      async () => {
        // stage a second selection on top of the applied one
        await controls.optionsList.openPopover(controlId);
        await controls.optionsList.selectOption('dog');
        await controls.optionsList.ensurePopoverIsClosed();
        await expect(queryBar.submitButton).toHaveText('Update');

        await dashboard.resetChanges();

        await expect(dashboard.unsavedChangesIndicator).toBeHidden();
        await expectMetricValue(ANIMALS_COUNT);
        await expect.poll(() => controls.optionsList.getSelectionsString(controlId)).toBe('Any');
      }
    );
  });

  spaceTest('turning on auto-apply publishes staged selections', async ({ page, pageObjects }) => {
    const { controls, dashboard, queryBar } = pageObjects;

    await dashboard.openDashboardWithIdInEditMode(dashboardId);
    const controlId = await controls.getOnlyControlId();
    await expect.poll(() => readMetricValue(page)).toBe(ANIMALS_COUNT);

    await controls.optionsList.openPopover(controlId);
    await controls.optionsList.selectOption('cat');
    await controls.optionsList.ensurePopoverIsClosed();
    await expect(queryBar.submitButton).toHaveText('Update');
    expect(await readMetricValue(page)).toBe(ANIMALS_COUNT);

    await dashboard.openSettingsFlyout();
    await dashboard.toggleAutoApplyFilters(true);
    await dashboard.applyDashboardSettings();

    await expect.poll(() => readMetricValue(page)).toBe(CATS_COUNT);
    await expect(dashboard.unsavedChangesIndicator).toBeVisible();
  });
});

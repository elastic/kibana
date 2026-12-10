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
  ANIMALS_DATA_VIEW_TITLE,
  CONTROLS_DASHBOARD_ARCHIVE,
  CONTROLS_DASHBOARD_TITLE,
  DATA_VIEW_PICKER_LIST_A11Y_EXCLUDE,
  SIDE_NAV_A11Y_EXCLUDE,
} from '../constants';

let controlsDashboardId = '';

spaceTest.describe('Controls - accessibility', { tag: tags.deploymentAgnostic }, () => {
  spaceTest.beforeAll(async ({ scoutSpace }) => {
    const imported = await scoutSpace.savedObjects.load(CONTROLS_DASHBOARD_ARCHIVE);
    controlsDashboardId = findImportedSavedObjectId(
      imported,
      'dashboard',
      CONTROLS_DASHBOARD_TITLE
    );
  });

  spaceTest.beforeEach(async ({ browserAuth }) => {
    // The privileged role can't read the animals-* index in serverless security projects
    await browserAuth.loginAsAdmin();
  });

  spaceTest.afterAll(async ({ scoutSpace }) => {
    await scoutSpace.savedObjects.cleanStandardList();
  });

  spaceTest(
    'control editor flyout has no accessibility violations',
    async ({ page, pageObjects }) => {
      const { dashboard, controls } = pageObjects;
      await dashboard.openDashboardWithIdInEditMode(controlsDashboardId);
      await dashboard.addNewPanel('Control');
      await controls.editor.waitForOpen();

      await spaceTest.step('control editor flyout', async () => {
        const { violations } = await page.checkA11y({ exclude: [SIDE_NAV_A11Y_EXCLUDE] });
        expect(violations).toStrictEqual([]);
      });

      await spaceTest.step('data view picker open', async () => {
        await controls.editor.openDataViewPicker();
        const { violations } = await page.checkA11y({
          exclude: [SIDE_NAV_A11Y_EXCLUDE, DATA_VIEW_PICKER_LIST_A11Y_EXCLUDE],
        });
        expect(violations).toStrictEqual([]);
        await controls.editor.selectDataView(ANIMALS_DATA_VIEW_TITLE);
      });

      await spaceTest.step('field type filter open', async () => {
        await controls.editor.openFieldTypeFilter('keyword');
        const { violations } = await page.checkA11y({ exclude: [SIDE_NAV_A11Y_EXCLUDE] });
        expect(violations).toStrictEqual([]);
        await page.keyboard.press('Escape');
      });

      await spaceTest.step('options list control settings', async () => {
        await controls.editor.selectField('sound.keyword');
        const { violations } = await page.checkA11y({ exclude: [SIDE_NAV_A11Y_EXCLUDE] });
        expect(violations).toStrictEqual([]);
      });

      await spaceTest.step('range slider control settings', async () => {
        await controls.editor.selectField('weightLbs');
        await controls.editor.selectControlType('range_slider_control');
        await page.testSubj
          .locator('rangeSliderControl__stepAdditionalSetting')
          .waitFor({ state: 'visible' });
        const { violations } = await page.checkA11y({ exclude: [SIDE_NAV_A11Y_EXCLUDE] });
        expect(violations).toStrictEqual([]);
      });

      await controls.editor.cancel();
    }
  );

  spaceTest('rendered controls have no accessibility violations', async ({ page, pageObjects }) => {
    const { dashboard, controls } = pageObjects;
    await dashboard.openDashboardWithId(controlsDashboardId);
    await expect(controls.frames).toHaveCount(2);
    const [optionsListId, rangeSliderId] = await controls.getControlIds();

    await spaceTest.step('dashboard with options list and range slider', async () => {
      const { violations } = await page.checkA11y({ exclude: [SIDE_NAV_A11Y_EXCLUDE] });
      expect(violations).toStrictEqual([]);
    });

    await spaceTest.step('options list popover', async () => {
      await controls.optionsList.openPopover(optionsListId);
      const { violations } = await page.checkA11y({ exclude: [SIDE_NAV_A11Y_EXCLUDE] });
      expect(violations).toStrictEqual([]);
      await controls.optionsList.ensurePopoverIsClosed();
    });

    await spaceTest.step('range slider popover', async () => {
      await controls.rangeSlider.openPopover(rangeSliderId);
      // EuiDualRange drops aria-label from its thumbs with showInput="inputWithPopover" (EUI-owned)
      const { violations } = await page.checkA11y({
        exclude: [
          SIDE_NAV_A11Y_EXCLUDE,
          '[data-test-subj="rangeSlider__slider"] ~ [role="slider"]',
        ],
      });
      expect(violations).toStrictEqual([]);
      await controls.rangeSlider.ensurePopoverIsClosed();
    });
  });
});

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
  LENS_BASIC_DATA_VIEW,
  LENS_BASIC_TIME_RANGE,
  LENS_REPORTING_A11Y_EXCLUDE,
  LENS_REPORTING_DASHBOARD_TITLE,
  LENS_REPORTING_KIBANA_ARCHIVE,
  LENS_REPORTING_XY_PANEL_TITLE as PANEL_TITLE,
} from '../constants';

let dashboardId = '';

spaceTest.describe(
  'Dashboard panel drilldowns - accessibility',
  { tag: tags.deploymentAgnostic },
  () => {
    spaceTest.beforeAll(async ({ scoutSpace, apiServices }) => {
      const imported = await scoutSpace.savedObjects.load(LENS_REPORTING_KIBANA_ARCHIVE);
      dashboardId = findImportedSavedObjectId(
        imported,
        'dashboard',
        LENS_REPORTING_DASHBOARD_TITLE
      );
      // Target for the dashboard-to-dashboard drilldown form
      await apiServices.dashboard.create(
        { title: `Drilldown a11y target ${scoutSpace.id}`, panels: [] },
        scoutSpace.id
      );
      await scoutSpace.uiSettings.setDefaultIndex(LENS_BASIC_DATA_VIEW);
      await scoutSpace.uiSettings.setDefaultTime(LENS_BASIC_TIME_RANGE);
    });

    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsPrivilegedUser();
    });

    spaceTest.afterAll(async ({ scoutSpace }) => {
      await scoutSpace.uiSettings.unset('defaultIndex', 'timepicker:timeDefaults');
      await scoutSpace.savedObjects.cleanStandardList();
    });

    spaceTest(
      'create and manage drilldown flyouts have no accessibility violations',
      async ({ page, pageObjects }) => {
        const { dashboard } = pageObjects;
        const changeDrilldownType = page.testSubj.locator('changeDrilldownType');
        const drilldownNameInput = page.testSubj.locator('drilldownNameInput');
        await dashboard.openDashboardWithIdInEditMode(dashboardId);
        await dashboard.clickPanelAction(
          'embeddablePanelAction-OPEN_FLYOUT_ADD_DRILLDOWN',
          PANEL_TITLE
        );

        await spaceTest.step('drilldown type list', async () => {
          await page.testSubj
            .locator('drilldownFactoryItem-dashboard_drilldown')
            .waitFor({ state: 'visible' });
          const { violations } = await page.checkA11y({ exclude: LENS_REPORTING_A11Y_EXCLUDE });
          expect(violations).toStrictEqual([]);
        });

        await spaceTest.step('dashboard drilldown form', async () => {
          await page.testSubj.locator('drilldownFactoryItem-dashboard_drilldown').click();
          await drilldownNameInput.waitFor({ state: 'visible' });
          const { violations } = await page.checkA11y({ exclude: LENS_REPORTING_A11Y_EXCLUDE });
          expect(violations).toStrictEqual([]);
        });

        await spaceTest.step('url drilldown form', async () => {
          await changeDrilldownType.click();
          await page.testSubj.locator('drilldownFactoryItem-url_drilldown').click();
          await page.testSubj
            .locator('url-template-editor-container')
            .waitFor({ state: 'visible' });
          const { violations } = await page.checkA11y({ exclude: LENS_REPORTING_A11Y_EXCLUDE });
          expect(violations).toStrictEqual([]);
        });

        await spaceTest.step('discover drilldown form', async () => {
          await changeDrilldownType.click();
          await page.testSubj.locator('drilldownFactoryItem-discover_drilldown').click();
          await drilldownNameInput.waitFor({ state: 'visible' });
          const { violations } = await page.checkA11y({ exclude: LENS_REPORTING_A11Y_EXCLUDE });
          expect(violations).toStrictEqual([]);
        });

        await spaceTest.step('manage drilldowns flyout', async () => {
          const submitButton = page.testSubj.locator('drilldownWizardSubmit');
          await submitButton.click();
          await submitButton.waitFor({ state: 'hidden' });
          await dashboard.clickPanelAction(
            'embeddablePanelAction-OPEN_FLYOUT_EDIT_DRILLDOWN',
            PANEL_TITLE
          );
          await page.testSubj.locator('drilldownListItemName').waitFor({ state: 'visible' });
          const { violations } = await page.checkA11y({ exclude: LENS_REPORTING_A11Y_EXCLUDE });
          expect(violations).toStrictEqual([]);
        });
      }
    );
  }
);

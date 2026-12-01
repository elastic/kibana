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
  CUSTOMIZE_PANEL_A11Y_INCLUDE,
  DASHBOARD_A11Y_EXCLUDE,
  LENS_BASIC_DATA_VIEW,
  LENS_BASIC_TIME_RANGE,
  LENS_REPORTING_DASHBOARD_TITLE,
  LENS_REPORTING_KIBANA_ARCHIVE,
  LENS_REPORTING_XY_PANEL_TITLE as PANEL_TITLE,
} from '../constants';

let dashboardId = '';

// Customize panel, maximize and clone panel are scanned in panel_time_range, panel_expand_toggle and dashboard_lens_by_value
spaceTest.describe(
  'Dashboard panel actions - accessibility',
  { tag: tags.deploymentAgnostic },
  () => {
    spaceTest.beforeAll(async ({ scoutSpace }) => {
      const imported = await scoutSpace.savedObjects.load(LENS_REPORTING_KIBANA_ARCHIVE);
      dashboardId = findImportedSavedObjectId(
        imported,
        'dashboard',
        LENS_REPORTING_DASHBOARD_TITLE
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
      'panel context menu has no accessibility violations',
      async ({ page, pageObjects }) => {
        await pageObjects.dashboard.openDashboardWithId(dashboardId);
        await pageObjects.dashboard.openPanelContextMenu(PANEL_TITLE);
        const { violations } = await page.checkA11y({ exclude: DASHBOARD_A11Y_EXCLUDE });
        expect(violations).toStrictEqual([]);
      }
    );

    spaceTest('inspector flyout has no accessibility violations', async ({ page, pageObjects }) => {
      const { dashboard, inspector } = pageObjects;
      await dashboard.openDashboardWithId(dashboardId);
      await dashboard.openInspector(PANEL_TITLE);

      await spaceTest.step('data view', async () => {
        const { violations } = await page.checkA11y({ exclude: DASHBOARD_A11Y_EXCLUDE });
        expect(violations).toStrictEqual([]);
      });

      await spaceTest.step('view chooser open', async () => {
        await inspector.viewChooser.click();
        await page.testSubj.locator('inspectorViewChooserRequests').waitFor({ state: 'visible' });
        const { violations } = await page.checkA11y({ exclude: DASHBOARD_A11Y_EXCLUDE });
        expect(violations).toStrictEqual([]);
        await page.keyboard.press('Escape');
      });

      await spaceTest.step('requests statistics', async () => {
        await inspector.openInspectorRequestsView();
        await inspector.requests.statisticsTab.waitFor({ state: 'visible' });
        const { violations } = await page.checkA11y({ exclude: DASHBOARD_A11Y_EXCLUDE });
        expect(violations).toStrictEqual([]);
      });

      await spaceTest.step('request tab', async () => {
        await inspector.requests.requestTab.click();
        await inspector.requests.codeViewer.waitFor({ state: 'visible' });
        const { violations } = await page.checkA11y({ exclude: DASHBOARD_A11Y_EXCLUDE });
        expect(violations).toStrictEqual([]);
      });

      await spaceTest.step('response tab', async () => {
        await inspector.requests.responseTab.click();
        await inspector.requests.codeViewer.waitFor({ state: 'visible' });
        const { violations } = await page.checkA11y({ exclude: DASHBOARD_A11Y_EXCLUDE });
        expect(violations).toStrictEqual([]);
      });
    });

    spaceTest(
      'copy to dashboard modal has no accessibility violations',
      async ({ page, pageObjects }) => {
        await pageObjects.dashboard.openDashboardWithId(dashboardId);
        await pageObjects.dashboard.clickPanelAction(
          'embeddablePanelAction-copyToDashboard',
          PANEL_TITLE
        );
        await page.testSubj.locator('cancelCopyToButton').waitFor({ state: 'visible' });

        const { violations } = await page.checkA11y({ exclude: DASHBOARD_A11Y_EXCLUDE });
        expect(violations).toStrictEqual([]);
      }
    );

    spaceTest(
      'panel with a hidden title has no accessibility violations',
      async ({ page, pageObjects }) => {
        const { dashboard } = pageObjects;
        await dashboard.openDashboardWithIdInEditMode(dashboardId);
        await dashboard.openCustomizePanel(PANEL_TITLE);

        await spaceTest.step('customize panel flyout with title hidden', async () => {
          const showTitleSwitch = page.testSubj.locator('customEmbeddablePanelHideTitleSwitch');
          await showTitleSwitch.click();
          await showTitleSwitch
            .and(page.locator('[aria-checked="false"]'))
            .waitFor({ state: 'visible' });
          const { violations } = await page.checkA11y({ include: CUSTOMIZE_PANEL_A11Y_INCLUDE });
          expect(violations).toStrictEqual([]);
        });

        await spaceTest.step('dashboard with untitled panel', async () => {
          await dashboard.saveCustomizePanel();
          await expect(dashboard.getPanelTitlesLocator()).not.toContainText([PANEL_TITLE]);
          const { violations } = await page.checkA11y({ exclude: DASHBOARD_A11Y_EXCLUDE });
          expect(violations).toStrictEqual([]);
        });
      }
    );
  }
);

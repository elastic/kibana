/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DebugState } from '@elastic/charts';
import type { ScoutPage } from '@kbn/scout';
import { findImportedSavedObjectId, spaceTest, tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { CONTROLS_DASHBOARD_ARCHIVE, OPTIONS_LIST_DASHBOARD_TITLE } from '../constants';

// How the request is built from the dashboard query, time range and filters is covered by unit
// tests, and the suggestions by the API tests: these tests only check that the control and the
// rest of the dashboard are wired together.

let dashboardId = '';

/**
 * Reads the number of slices of the pie chart from the `@elastic/charts` debug state, which the
 * chart only renders after `_echDebugStateFlag` is set before the page loads
 */
const getPieSliceCount = async (page: ScoutPage): Promise<number> => {
  const status = page.testSubj
    .locator('partitionVisChart')
    .locator('.echChartStatus[data-ech-render-complete="true"]');
  await status.waitFor({ state: 'attached' });
  const debugState = JSON.parse(
    (await status.getAttribute('data-ech-debug-state')) ?? '{}'
  ) as DebugState;
  return debugState.partition?.[0]?.partitions?.length ?? 0;
};

spaceTest.describe(
  'Controls - options list and dashboard interaction',
  { tag: tags.deploymentAgnostic },
  () => {
    spaceTest.beforeAll(async ({ scoutSpace }) => {
      const imported = await scoutSpace.savedObjects.load(CONTROLS_DASHBOARD_ARCHIVE);
      dashboardId = findImportedSavedObjectId(imported, 'dashboard', OPTIONS_LIST_DASHBOARD_TITLE);
    });

    spaceTest.beforeEach(async ({ browserAuth, context }) => {
      await context.addInitScript(() => {
        (window as unknown as { _echDebugStateFlag?: boolean })._echDebugStateFlag = true;
      });
      // The privileged role can't read the animals-* index in serverless security projects
      await browserAuth.loginAsAdmin();
    });

    spaceTest.afterAll(async ({ scoutSpace }) => {
      await scoutSpace.savedObjects.cleanStandardList();
    });

    spaceTest('selections apply to the dashboard', async ({ page, pageObjects }) => {
      const { controls, dashboard } = pageObjects;
      const { optionsList } = controls;

      await dashboard.openDashboardWithIdInEditMode(dashboardId);
      await expect(controls.frames).toHaveCount(1);
      const [controlId] = await controls.getControlIds();

      await spaceTest.step('selecting options filters the pie chart', async () => {
        await optionsList.openPopover(controlId);
        await optionsList.selectOption('hiss');
        await optionsList.selectOption('grr');
        await optionsList.ensurePopoverIsClosed();

        await expect(optionsList.getSelectionsLocator(controlId)).toHaveText('hiss, grr', {
          useInnerText: true,
        });
        await dashboard.waitForRenderComplete();
        await expect.poll(() => getPieSliceCount(page)).toBe(2);
      });

      await spaceTest.step('excluding the selections filters them out', async () => {
        await optionsList.openPopover(controlId);
        await optionsList.setIncludeSelections(false);
        await optionsList.ensurePopoverIsClosed();

        await dashboard.waitForRenderComplete();
        // The pie chart shows the top 5 sounds, so it is full when the 2 selected ones are excluded
        await expect.poll(() => getPieSliceCount(page)).toBe(5);
      });

      await spaceTest.step('including the selections filters to them again', async () => {
        await optionsList.openPopover(controlId);
        await optionsList.setIncludeSelections(true);
        await optionsList.ensurePopoverIsClosed();

        await dashboard.waitForRenderComplete();
        await expect.poll(() => getPieSliceCount(page)).toBe(2);
      });

      await spaceTest.step('selections are restored when the dashboard is reopened', async () => {
        await page.gotoApp('dashboards');
        // The dashboard has unsaved changes, which the listing page offers to continue editing
        await dashboard.continueEditingUnsavedChanges(OPTIONS_LIST_DASHBOARD_TITLE);

        await expect(optionsList.getSelectionsLocator(controlId)).toHaveText('hiss, grr', {
          useInnerText: true,
        });
        await expect.poll(() => getPieSliceCount(page)).toBe(2);
      });
    });

    spaceTest('discarding changes resets the selections', async ({ page, pageObjects }) => {
      const { controls, dashboard } = pageObjects;
      const { optionsList } = controls;

      const selectBark = async (controlId: string) => {
        await optionsList.openPopover(controlId);
        await optionsList.selectOption('bark');
        await optionsList.ensurePopoverIsClosed();
        await expect(optionsList.getSelectionsLocator(controlId)).toHaveText('bark', {
          useInnerText: true,
        });
        // Leaving edit mode only asks to discard once the dashboard has registered the change
        await expect(dashboard.unsavedChangesIndicator).toBeVisible();
      };

      await dashboard.openDashboardWithIdInEditMode(dashboardId);
      await expect(controls.frames).toHaveCount(1);
      const [controlId] = await controls.getControlIds();

      await spaceTest.step('resetting the dashboard changes', async () => {
        await selectBark(controlId);
        await dashboard.resetChanges();

        await expect.poll(() => optionsList.getSelectionsString(controlId)).toBe('Any');
      });

      await spaceTest.step('leaving edit mode and discarding the changes', async () => {
        await selectBark(controlId);
        await dashboard.clickCancelOutOfEditMode({ discardChanges: true });

        await expect.poll(() => optionsList.getSelectionsString(controlId)).toBe('Any');
      });

      await spaceTest.step('the dashboard reopens without unsaved changes', async () => {
        // The dashboard clears its backup of the unsaved changes shortly after they are discarded,
        // so a dashboard that is opened before that still restores the discarded selections
        await expect
          .poll(() =>
            page.evaluate(() => window.sessionStorage.getItem('dashboardStateManagerPanels') ?? '')
          )
          .not.toContain('pinned_panels');

        await dashboard.openDashboardWithIdInEditMode(dashboardId);

        await expect(dashboard.unsavedChangesIndicator).toBeHidden();
        await expect.poll(() => optionsList.getSelectionsString(controlId)).toBe('Any');
      });
    });
  }
);

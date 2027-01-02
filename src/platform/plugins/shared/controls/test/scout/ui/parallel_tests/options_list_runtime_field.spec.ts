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
import { enableChartDebug, getPieSliceLabels } from '../chart_debug';
import { RUNTIME_FIELD_ARCHIVE, RUNTIME_FIELD_DASHBOARD_TITLE } from '../constants';

// The counts of the suggestions of the runtime field are covered by the API tests: this test
// checks that a control can be created on a runtime field, and that its selections filter the dashboard.

let dashboardId = '';

spaceTest.describe(
  'Controls - options list on a runtime field',
  { tag: tags.deploymentAgnostic },
  () => {
    spaceTest.beforeAll(async ({ scoutSpace }) => {
      const imported = await scoutSpace.savedObjects.load(RUNTIME_FIELD_ARCHIVE);
      dashboardId = findImportedSavedObjectId(imported, 'dashboard', RUNTIME_FIELD_DASHBOARD_TITLE);
    });

    spaceTest.beforeEach(async ({ browserAuth, context }) => {
      await enableChartDebug(context);
      // The privileged role can't read the animals-* index in serverless security projects
      await browserAuth.loginAsAdmin();
    });

    spaceTest.afterAll(async ({ scoutSpace }) => {
      await scoutSpace.savedObjects.cleanStandardList();
    });

    spaceTest(
      'a control on a runtime field filters the dashboard',
      async ({ page, pageObjects }) => {
        const { controls, dashboard } = pageObjects;
        const { optionsList } = controls;

        await dashboard.openDashboardWithIdInEditMode(dashboardId);
        await expect(controls.frames).toHaveCount(0);

        await spaceTest.step('creates a control on the runtime field', async () => {
          await dashboard.addNewPanel('Control');
          await controls.editor.waitForOpen();
          await controls.editor.openDataViewPicker();
          await controls.editor.selectDataView('animals-runtime-field');
          await controls.editor.selectField('testRuntimeField');
          await controls.editor.save();

          await expect(controls.frames).toHaveCount(1);
        });

        const controlId = await controls.getOnlyControlId();

        await spaceTest.step('suggests the values of the runtime field', async () => {
          await optionsList.openPopover(controlId);
          // Other specs add documents to the animals-* indices while they run, which can add
          // more suggestions: only the ones of the archive are expected
          await expect
            .poll(async () => Object.keys(await optionsList.getAvailableOptions()))
            .toStrictEqual(expect.arrayContaining(['B', 'G', 'H', 'M', 'R']));
          await optionsList.ensurePopoverIsClosed();
        });

        await spaceTest.step('selecting a suggestion filters the pie chart', async () => {
          await optionsList.openPopover(controlId);
          await optionsList.selectOption('B');
          await optionsList.ensurePopoverIsClosed();

          await dashboard.waitForRenderComplete();
          await expect.poll(() => getPieSliceLabels(page)).toStrictEqual(['bark', 'bow ow ow']);
        });
      }
    );
  }
);

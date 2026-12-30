/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  CONTENT_LIST_TEST_SUBJECTS,
  getContentListToolbarSubjects,
} from '@kbn/content-list-common';
import { spaceTest, tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';

const LENS_BASIC_KIBANA_ARCHIVE =
  'x-pack/platform/test/functional/fixtures/kbn_archives/lens/lens_basic.json';
const LENS_BASIC_DATA_VIEW = 'logstash-*';
const LENS_BASIC_TITLE = 'Artistpreviouslyknownaslens';
const LENS_BASIC_TIME_RANGE = {
  from: 'Sep 22, 2015 @ 00:00:00.000',
  to: 'Sep 23, 2015 @ 00:00:00.000',
};

spaceTest.describe('Visualizations tab navigation', { tag: tags.stateful.classic }, () => {
  spaceTest.beforeAll(async ({ scoutSpace }) => {
    await scoutSpace.savedObjects.load(LENS_BASIC_KIBANA_ARCHIVE);
    await scoutSpace.uiSettings.setDefaultIndex(LENS_BASIC_DATA_VIEW);
    await scoutSpace.uiSettings.setDefaultTime(LENS_BASIC_TIME_RANGE);
  });

  spaceTest.afterAll(async ({ scoutSpace }) => {
    await scoutSpace.uiSettings.unset('defaultIndex', 'timepicker:timeDefaults');
    await scoutSpace.savedObjects.cleanStandardList();
  });

  spaceTest(
    'finds and opens a Lens visualization and returns to the Visualizations tab',
    async ({ browserAuth, page, pageObjects }) => {
      await browserAuth.loginAsPrivilegedUser();
      const listing = page.testSubj.locator('visualizationLandingPage');
      const table = listing.getByTestId(CONTENT_LIST_TEST_SUBJECTS.table);
      await page.gotoApp('dashboards', { hash: '/list/visualizations', readyWhen: table });

      const itemLinks = table.getByTestId(CONTENT_LIST_TEST_SUBJECTS.itemLink);
      const visualization = itemLinks.and(table.getByText(LENS_BASIC_TITLE, { exact: true }));
      const typeHeader = table.locator('[data-test-subj^="tableHeaderCell_typeTitle_"]');
      await typeHeader.getByRole('button').click();
      await expect(typeHeader).toHaveAttribute('aria-sort', 'ascending');

      const pieVisualization = itemLinks.and(table.getByText('A Pie', { exact: true }));
      await expect(pieVisualization).toBeVisible();
      const searchBox = listing.getByTestId(getContentListToolbarSubjects().searchBox);
      await searchBox.fill(LENS_BASIC_TITLE);
      await searchBox.press('Enter');
      await expect(pieVisualization).toBeHidden();
      await visualization.click();
      await expect(pageObjects.lens.lensApp).toBeVisible();

      await page.testSubj
        .locator('breadcrumbs')
        .locator('[data-test-subj~="breadcrumb"][href*="#/list/visualizations"]')
        .click();
      await expect(page).toHaveURL(/#\/list\/visualizations(?:\?|$)/);
      await expect(visualization).toBeVisible();
    }
  );
});

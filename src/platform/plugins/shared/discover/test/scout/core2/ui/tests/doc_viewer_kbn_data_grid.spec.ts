/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Baseline real-browser coverage of the doc-viewer fields table rendered by
 * `@kbn/discover-data-grid`, selected through the internal
 * `discover.kbnDataGridEnabled` feature flag.
 *
 * The new renderer is intentionally incomplete, so this spec only covers what
 * the foundation owns: grid semantics, bounded virtualization, scroll
 * restoration, keyboard navigation to off-screen rows, pinning with the
 * keyboard, cell actions and details, and accessibility.
 *
 * These tests will be moved to the parallel datagrid tests when the feature flag is removed.
 */

import type { Locator, ScoutPage } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { test, testData } from '../fixtures';

const KBN_DATA_GRID_FLAG = 'discover.kbnDataGridEnabled';
const FIELDS_GRID_TEST_SUBJ = 'UnifiedDocViewerTableGrid';
const DOC_VIEWER_TEST_SUBJ = 'kbnDocViewer';
// The grid's default number of rows rendered beyond each edge of its viewport.
const ROW_OVERSCAN = 5;

// Waits for the fields table to show its rows in the new grid. Unlike `EuiDataGrid`, the new grid
// puts the test subject on the element with the `grid` role, which tells the two renderers apart.
const waitForFieldsGrid = async (page: ScoutPage) => {
  const grid = page.testSubj.locator(FIELDS_GRID_TEST_SUBJ);
  await expect(grid).toHaveAttribute('role', 'grid');
  await expect(grid.getByRole('rowheader', { name: /@timestamp/ })).toBeVisible();
  return grid;
};

// The field of the row at the top of the visible rows, just below the sticky header, or null until
// that row is rendered.
const getFieldAtTop = (grid: Locator): Promise<string | null> =>
  grid.evaluate((element) => {
    const [headerRowGroup, bodyRowGroup] = element.querySelectorAll('[role="rowgroup"]');
    const lineBelowHeader = headerRowGroup.getBoundingClientRect().bottom + 1;
    const rowAtTop = Array.from(bodyRowGroup.children).find((row) => {
      const { top, bottom } = row.getBoundingClientRect();
      return top <= lineBelowHeader && bottom > lineBelowHeader;
    });
    const valueTestSubj = rowAtTop
      ?.querySelector('[data-test-subj^="tableDocViewRow-"][data-test-subj$="-value"]')
      ?.getAttribute('data-test-subj');
    return valueTestSubj?.slice('tableDocViewRow-'.length, -'-value'.length) ?? null;
  });

// Scrolls the fields table halfway and returns the field at its top, once the rows there render.
const scrollHalfway = async (grid: Locator): Promise<string | null> => {
  await grid.evaluate((element) => {
    element.scrollTop = (element.scrollHeight - element.clientHeight) / 2;
  });
  await expect.poll(() => getFieldAtTop(grid)).not.toBeNull();
  const fieldAtTop = await getFieldAtTop(grid);
  expect(fieldAtTop).not.toBe('@timestamp');
  return fieldAtTop;
};

// The value cell of a field, which the doc viewer marks with a test subject per field.
const getValueCell = (page: ScoutPage, grid: Locator, field: string) =>
  grid
    .getByRole('gridcell')
    .filter({ has: page.testSubj.locator(`tableDocViewRow-${field}-value`) });

test.describe(
  'Discover doc viewer - fields table rendered by the Kibana data grid foundation',
  { tag: '@local-stateful-classic' },
  () => {
    test.beforeAll(async ({ apiServices, kbnClient, uiSettings }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': { [KBN_DATA_GRID_FLAG]: true },
      });
      await kbnClient.importExport.load(testData.DISCOVER_KBN_ARCHIVE);
      await uiSettings.set({
        defaultIndex: testData.DEFAULT_DATA_VIEW,
        'timepicker:timeDefaults': JSON.stringify(testData.DEFAULT_TIME_RANGE),
      });
    });

    test.beforeEach(async ({ browserAuth, pageObjects }) => {
      await browserAuth.loginAsViewer();
      await pageObjects.discover.goto({ queryMode: 'classic' });
      await pageObjects.dataGrid.waitForLoad();
      await pageObjects.dataGrid.waitForDocTableRendered();
      await pageObjects.docViewer.openAndWaitForFlyout({ rowIndex: 0 });
    });

    test.afterAll(async ({ apiServices, kbnClient, uiSettings }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': { [KBN_DATA_GRID_FLAG]: null },
      });
      await uiSettings.unset('defaultIndex', 'timepicker:timeDefaults');
      await kbnClient.importExport.unload(testData.DISCOVER_KBN_ARCHIVE);
    });

    test('mounts only the rows near the viewport of a long document', async ({ page }) => {
      const grid = await waitForFieldsGrid(page);

      // Read the row count and geometry in one evaluation, so they all come from the same render.
      const { logicalRowCount, viewportHeight, rowHeights } = await grid.evaluate((element) => ({
        logicalRowCount: Number(element.getAttribute('aria-rowcount')),
        viewportHeight: element.clientHeight,
        rowHeights: Array.from(
          element.querySelectorAll('[role="row"]'),
          (row) => row.getBoundingClientRect().height
        ),
      }));
      const mountedRowCount = rowHeights.length;
      // Even if every row were as short as the shortest mounted one, the grid may only mount the rows
      // that fit its viewport, the overscan on each side, and one retained active row.
      const maxMountedRowCount =
        Math.ceil(viewportHeight / Math.min(...rowHeights)) + 2 * ROW_OVERSCAN + 1;

      expect(mountedRowCount).toBeGreaterThan(1);
      expect(mountedRowCount).toBeLessThan(logicalRowCount);
      expect(mountedRowCount).toBeLessThanOrEqual(maxMountedRowCount);
    });

    test('starts at the same field after switching to another Discover tab and back', async ({
      page,
      pageObjects,
    }) => {
      const { discover, unifiedTabs } = pageObjects;
      const grid = await waitForFieldsGrid(page);
      const fieldAtTop = await scrollHalfway(grid);

      await discover.createNewTabAndSearch();
      await unifiedTabs.selectTab(0);
      await discover.waitUntilTabIsLoaded();

      await expect(grid).toHaveAttribute('role', 'grid');
      await expect.poll(() => getFieldAtTop(grid)).toBe(fieldAtTop);
    });

    test('moves focus to the off-screen last row with Ctrl+End', async ({ page }) => {
      const grid = await waitForFieldsGrid(page);
      // Rows are sorted by field name, so `xss` is last and initially not mounted. Ctrl+End moves
      // to the last cell of the grid, the cell that holds the value of `xss`.
      const lastCell = grid
        .getByRole('gridcell')
        .filter({ has: page.testSubj.locator('tableDocViewRow-xss-value') });
      await grid.getByRole('rowheader', { name: /@timestamp/ }).click();
      await expect(lastCell).toHaveCount(0);

      await page.keyboard.press('Control+End');

      await expect(lastCell).toBeFocused();
      await expect(lastCell).toBeInViewport();
    });

    test('pins a field with the keyboard, which moves it to the first row with focus on its pin cell', async ({
      page,
    }) => {
      const grid = await waitForFieldsGrid(page);
      // `xss` is the last field, so pinning it moves it from the bottom of the grid to the top.
      const pinButton = page.testSubj.locator('unifiedDocViewer_pinControlButton_xss');
      const pinCell = grid.getByRole('gridcell').filter({ has: pinButton });
      const valueCell = grid
        .getByRole('gridcell')
        .filter({ has: page.testSubj.locator('tableDocViewRow-xss-value') });
      const xssRow = grid.getByRole('row').filter({ has: pinButton });
      await grid.getByRole('rowheader', { name: /@timestamp/ }).click();

      // Ctrl+End moves to the value of `xss` once its row renders, and Home to its pin cell, where
      // Enter pins the field.
      await page.keyboard.press('Control+End');
      await expect(valueCell).toBeFocused();
      await page.keyboard.press('Home');
      await expect(pinCell).toBeFocused();
      await page.keyboard.press('Enter');

      await expect(pinButton).toHaveAttribute('aria-label', 'Unpin field');
      await expect(xssRow).toHaveAttribute('aria-rowindex', '2');
      await expect(pinCell).toBeFocused();
      await expect(pinCell).toBeInViewport();
    });

    test("filters for a value from its cell's details with the keyboard", async ({
      page,
      pageObjects,
    }) => {
      const grid = await waitForFieldsGrid(page);
      const valueCell = getValueCell(page, grid, 'bytes');
      const details = page.getByRole('dialog', { name: 'Cell details' });
      await valueCell.click();

      await page.keyboard.press('Enter');
      // Focus starts on the details' body, which scrolls their content.
      await expect(page.testSubj.locator('discoverDataGridCellDetailsBody')).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(details.getByRole('button', { name: 'Close cell details' })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(details.getByRole('button', { name: 'Filter for value' })).toBeFocused();
      await page.keyboard.press('Enter');

      await expect.poll(() => pageObjects.filterBar.hasFilter({ field: 'bytes' })).toBe(true);
    });

    test("opens a cell's details over the flyout with Enter and closes them with Escape, back to the cell", async ({
      page,
      pageObjects,
    }) => {
      const grid = await waitForFieldsGrid(page);
      const valueCell = getValueCell(page, grid, 'bytes');
      const details = page.getByRole('dialog', { name: 'Cell details' });
      await valueCell.click();

      await page.keyboard.press('Enter');

      await expect(page.testSubj.locator('discoverDataGridCellDetailsBody')).toBeFocused();
      // A trial click fails if anything, such as the flyout, covers the details.
      await details.getByRole('button', { name: 'Filter for value' }).click({ trial: true });
      const { violations } = await page.checkA11y({
        include: [`[data-test-subj="${DOC_VIEWER_TEST_SUBJ}"]`, '[role="dialog"]'],
      });
      expect(violations).toStrictEqual([]);

      await page.keyboard.press('Escape');
      await expect(details).toBeHidden();
      await expect(valueCell).toBeFocused();
      // Discover's flyout pushes the page, and ignores Escape pressed in the grid.
      await expect(pageObjects.docViewer.getFlyout()).toBeVisible();
    });

    test('has no accessibility violations in the doc viewer', async ({ page }) => {
      await waitForFieldsGrid(page);

      // The doc viewer also contains the markup the grid renders next to its grid element, such as
      // its focus guards and live region.
      const { violations } = await page.checkA11y({
        include: [`[data-test-subj="${DOC_VIEWER_TEST_SUBJ}"]`],
      });

      expect(violations).toStrictEqual([]);
    });
  }
);

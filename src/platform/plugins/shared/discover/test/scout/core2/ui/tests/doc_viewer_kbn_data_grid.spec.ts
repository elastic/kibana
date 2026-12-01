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
 * The new renderer is intentionally incomplete (no cell actions or details, pin
 * control, or scroll restoration yet), so this spec only covers what the
 * foundation owns: grid semantics, bounded virtualization, keyboard navigation
 * to off-screen rows, column sizing and pointer resizing, density and
 * accessibility.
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
// Column edges are whole pixels, so a measured width may differ from its expected value by rounding.
const PIXEL_TOLERANCE = 1;

const getBox = (locator: Locator) =>
  locator.evaluate((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  });

// Waits for the fields table to show its rows in the new grid. Unlike `EuiDataGrid`, the new grid
// puts the test subject on the element with the `grid` role, which tells the two renderers apart.
const waitForFieldsGrid = async (page: ScoutPage) => {
  const grid = page.testSubj.locator(FIELDS_GRID_TEST_SUBJ);
  await expect(grid).toHaveAttribute('role', 'grid');
  await expect(grid.getByRole('gridcell', { name: /@timestamp/ })).toBeVisible();
  return grid;
};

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

    test('moves focus to the off-screen last row with Ctrl+End', async ({ page }) => {
      const grid = await waitForFieldsGrid(page);
      // Rows are sorted by field name, so `xss` is last and initially not mounted. Ctrl+End moves
      // to the last cell of the grid, the cell that holds the value of `xss`.
      const lastCell = grid
        .getByRole('gridcell')
        .filter({ has: page.testSubj.locator('tableDocViewRow-xss-value') });
      await grid.getByRole('gridcell', { name: /@timestamp/ }).click();
      await expect(lastCell).toHaveCount(0);

      await page.keyboard.press('Control+End');

      await expect(lastCell).toBeFocused();
      await expect(lastCell).toBeInViewport();
    });

    test('sizes the field column like the legacy table, and resizes it with a pointer', async ({
      page,
    }) => {
      const grid = await waitForFieldsGrid(page);
      const fieldHeader = grid.getByRole('columnheader', { name: 'Field' });
      const valueHeader = grid.getByRole('columnheader', { name: 'Value' });
      const fieldCell = grid.getByRole('gridcell', { name: /@timestamp/ });

      // The field column takes 30% of the grid's content box, within 150–350px, and cells have the
      // legacy renderer's `cellPadding: 'm'`.
      const availableWidth = await grid.evaluate(
        (element: HTMLElement) =>
          element.getBoundingClientRect().width - (element.offsetWidth - element.clientWidth)
      );
      const start = await getBox(fieldHeader);
      expect(
        Math.abs(start.width - Math.min(Math.max(availableWidth * 0.3, 150), 350))
      ).toBeLessThanOrEqual(PIXEL_TOLERANCE);
      expect(
        await fieldCell.evaluate((element) => getComputedStyle(element).paddingInlineStart)
      ).toBe('6px');

      // Dragging the pointer-only handle at the inline end of the header widens the column, keeps
      // the body aligned with the header, and leaves the active cell focused.
      await fieldCell.click();
      await expect(fieldCell).toBeFocused();
      const handleX = start.x + start.width - 4;
      const handleY = start.y + start.height / 2;
      await page.mouse.move(handleX, handleY);
      await page.mouse.down();
      await page.mouse.move(handleX + 60, handleY, { steps: 6 });
      await page.mouse.up();

      const [fieldHeaderBox, valueHeaderBox, fieldCellBox] = await Promise.all([
        getBox(fieldHeader),
        getBox(valueHeader),
        getBox(fieldCell),
      ]);
      expect(Math.abs(fieldHeaderBox.width - (start.width + 60))).toBeLessThanOrEqual(
        PIXEL_TOLERANCE
      );
      expect(fieldCellBox.x).toBe(fieldHeaderBox.x);
      expect(fieldCellBox.width).toBe(fieldHeaderBox.width);
      expect(valueHeaderBox.x).toBe(fieldHeaderBox.x + fieldHeaderBox.width);
      await expect(fieldCell).toBeFocused();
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

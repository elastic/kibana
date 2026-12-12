/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Covers the ES|QL grouped ("cascade") layout's end-to-end UI interactions:
 * the layout renders with a group count, a row's context menu opens,
 * fullscreen works, documents within a group can be compared (also in
 * fullscreen, and the documents come back to their position afterwards), and
 * opting out of / back into grouping (plus switching to classic mode) renders
 * the expected layout.
 */

import { euiSelectors } from '@kbn/scout';
import type { Locator } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { selectors } from '@elastic/eui-test-helpers';
import { spaceTest } from '../../../common/ui/fixtures';
import { runCascadeQuery } from '../../../common/ui/fixtures/helpers';

const STATS_QUERY =
  'FROM logstash-* | STATS count = COUNT(bytes), average = AVG(memory) BY clientip';
// Groups by two fields, which exceeds the configured suggested-group limit.
const OVER_GROUP_LIMIT_STATS_QUERY =
  'FROM logstash-* | STATS count = COUNT(bytes), average = AVG(memory) BY clientip, extension';

spaceTest.describe(
  'Discover cascade layout - row actions, fullscreen, and mode switches',
  { tag: '@local-stateful-classic' },
  () => {
    spaceTest.beforeAll(async ({ discoverScoutSpace }) => {
      await discoverScoutSpace.setupDiscoverDefaults();
    });

    spaceTest.beforeEach(async ({ browserAuth, pageObjects }) => {
      await browserAuth.loginAsViewer();
      await pageObjects.discover.goto({ queryMode: 'esql' });
      await pageObjects.discover.waitUntilTabIsLoaded();
    });

    spaceTest.afterAll(async ({ discoverScoutSpace }) => {
      await discoverScoutSpace.teardownDiscoverDefaults();
    });

    spaceTest(
      'renders grouped results, supports row actions and fullscreen, and switches modes without errors',
      async ({ page, pageObjects }) => {
        const { dataGrid, discover } = pageObjects;

        await spaceTest.step(
          'a grouping query that exceeds the suggested group limit does not show the cascade layout',
          async () => {
            expect(await runCascadeQuery(pageObjects, OVER_GROUP_LIMIT_STATS_QUERY)).toBe(false);
            await dataGrid.waitForDocTableRendered();
            await expect(discover.getCascadeLayout()).toBeHidden();
            await expect(discover.getCascadeLayoutSwitch()).toBeHidden();
          }
        );

        await spaceTest.step(
          'an ES|QL grouping query shows the cascade layout with a group count',
          async () => {
            expect(await runCascadeQuery(pageObjects, STATS_QUERY)).toBe(true);
            await expect(discover.getCascadeLayout()).toBeVisible();
            await expect(discover.getCascadeLayoutSwitch()).toBeVisible();
            const groupCount = page.testSubj.locator('discoverQueryTotalHits');
            await expect(groupCount).toHaveText(/^\d[\d,]* groups$/);

            const totalGroups = Number((await groupCount.innerText()).replace(/\D/g, ''));
            const visibleRootRows = await discover.getCascadeLayoutVisibleRowIds();
            expect(totalGroups).toBeGreaterThanOrEqual(visibleRootRows.length);
          }
        );

        const firstRowId = await spaceTest.step('a row context menu opens and closes', async () => {
          const [rowId] = await discover.getCascadeLayoutVisibleRowIds();

          await page.testSubj.locator(`${rowId}-dscCascadeRowContextActionButton`).click();
          await expect(page.testSubj.locator('dscCascadeRowContextActionMenu')).toBeVisible();

          await page.keyboard.press('Escape');
          await expect(page.testSubj.locator('dscCascadeRowContextActionMenu')).toBeHidden();

          return rowId;
        });

        await spaceTest.step('expanding a row and entering/exiting fullscreen works', async () => {
          await discover.toggleCascadeLayoutRow(firstRowId);

          // `docTable` is the subj on the EuiDataGrid itself (the component-type guard
          // requires that). Scoped to the expanded row: while scrolled, the sticky pinned
          // group header renders a `createPortal` duplicate of row content elsewhere in
          // the DOM, so an unscoped page-wide locator can match the wrong copy.
          const expandedRow = page.locator(`[id="${firstRowId}"]`);
          const expandedRowGrid = page.components.dataGrid('docTable', expandedRow);
          await expect(expandedRowGrid.rows).not.toHaveCount(0);

          // The grid toolbar is rendered into the row's inline header (a sibling of the grid
          // cell) rather than inside the `docTable` element, and only moves back into the grid
          // while in fullscreen. The component object's fullscreen helpers look for the button
          // inside `docTable`, so the button is addressed from the row, which contains the
          // toolbar in both layouts.
          const fullScreenButton = expandedRow.getByTestId('dataGridFullScreenButton');
          const fullScreenGrid = expandedRow.locator(selectors.dataGrid.FULL_SCREEN_ROOT_SELECTOR);

          await fullScreenButton.click();
          await expect(fullScreenGrid).toBeVisible();
          await expect(fullScreenButton).toBeFocused();
          await expect(expandedRowGrid.rows).not.toHaveCount(0);

          await fullScreenButton.click();
          await expect(fullScreenGrid).toBeHidden();
          await expect(fullScreenButton).toBeFocused();
          // Rows are still rendered (the grid didn't unmount/lose its data) after exiting fullscreen.
          await expect(expandedRowGrid.rows).not.toHaveCount(0);
        });

        await spaceTest.step(
          'selected documents within a group can be compared, also in fullscreen',
          async () => {
            const expandedRow = page.locator(`[id="${firstRowId}"]`);
            const expandedRowGrid = page.components.dataGrid('docTable', expandedRow);
            const fullScreenButton = expandedRow.getByTestId('dataGridFullScreenButton');
            const fullScreenGrid = expandedRow.locator(
              selectors.dataGrid.FULL_SCREEN_ROOT_SELECTOR
            );
            const comparisonGrid = expandedRow.locator(
              '[data-test-subj="unifiedDataTableCompareDocuments"]'
            );
            const cascadeScrollContainer = page.testSubj.locator('dataCascadeScrollContainer');
            const rowAt = (grid: Locator, index: number) =>
              grid.locator(`${euiSelectors.dataGrid.ROW_SELECTOR}[data-index="${index}"]`);
            // where a row sits, relative to the top of the cascade's scroll container
            const getRowOffset = (row: Locator) =>
              row.evaluate((element) => {
                const container = element.closest('[data-test-subj="dataCascadeScrollContainer"]');
                if (!container) {
                  throw new Error('cascade scroll container not found');
                }
                return element.getBoundingClientRect().top - container.getBoundingClientRect().top;
              });

            const openComparison = async () => {
              await expandedRow.locator('[data-test-subj="unifiedDataTableSelectionBtn"]').click();
              await expect(page.testSubj.locator('unifiedDataTableSelectionMenu')).toBeVisible();
              await page.testSubj.click('unifiedDataTableCompareSelectedDocuments');
              await expect(page.testSubj.locator('unifiedDataTableComparisonDisplay')).toHaveText(
                'Comparing 2 results'
              );
            };

            // The cascade grid body renders rows with its own virtualizer, which doesn't set the
            // `data-grid-visible-row-index` attribute `dataGrid.selectRow()` relies on, so the
            // checkboxes are addressed through the `select` control column cells instead.
            // Every `clientip` group in the fixture has at least 2 documents.
            await expandedRowGrid.cell(0, 'select').locator('input[type="checkbox"]').check();
            await expandedRowGrid.cell(1, 'select').locator('input[type="checkbox"]').check();

            // Scrolls the cascade a document and a half further into the group, a position the documents
            // have to come back to once the comparison is left.
            const documentRow = rowAt(expandedRowGrid.locator, 1);
            const documentRowHeight = await documentRow.evaluate(
              (row) => row.getBoundingClientRect().height
            );
            await cascadeScrollContainer.evaluate((container, distance) => {
              container.scrollTop += distance;
            }, documentRowHeight * 1.5);
            const documentRowOffset = await getRowOffset(documentRow);

            // Leaving the comparison brings the documents back to the position they were left at.
            const expectDocumentsRestored = async () => {
              await expect(expandedRowGrid.rows).not.toHaveCount(0);
              await expect(async () => {
                expect(
                  Math.abs((await getRowOffset(documentRow)) - documentRowOffset)
                ).toBeLessThanOrEqual(1);
              }).toPass();
            };

            // Entering the comparison from the scrolled group puts its first field right below the group's
            // pinned header, where the documents were.
            await openComparison();
            await expect(comparisonGrid).toBeVisible();
            const pinnedHeader = expandedRow.getByTestId('dataCascadeInlineStickyHeader');
            await expect(async () => {
              const headerBottom = await pinnedHeader.evaluate(
                (header) => header.getBoundingClientRect().bottom
              );
              const firstFieldTop = await rowAt(comparisonGrid, 0).evaluate(
                (row) => row.getBoundingClientRect().top
              );
              expect(firstFieldTop).toBeGreaterThanOrEqual(headerBottom - 1);
            }).toPass();
            await expect(rowAt(comparisonGrid, 0)).toBeInViewport();
            await dataGrid.exitComparisonMode();
            await expectDocumentsRestored();

            // Entering the comparison keeps the grid in full screen, the comparison grid takes its place.
            await fullScreenButton.click();
            await expect(fullScreenGrid).toBeVisible();
            await openComparison();
            await expect(comparisonGrid.and(fullScreenGrid)).toBeVisible();
            // The comparison grid is rendered through the cascade's connected custom body, so it has no
            // inner virtualized (scrolling) container of its own: only the cascade scrolls.
            await expect(
              comparisonGrid.locator('[data-test-subj="discoverCascadeComparisonGridBody"]')
            ).toBeVisible();
            await expect(comparisonGrid.locator('.euiDataGrid__virtualized')).toHaveCount(0);
            await expect(rowAt(comparisonGrid, 0)).toBeInViewport();

            await fullScreenButton.click();
            await expect(fullScreenGrid).toBeHidden();
            await expect(comparisonGrid).toBeVisible();

            // The field rows render through that body, and every one of them is reachable by
            // scrolling the cascade itself: scrolling the cascade to the bottom edge of the
            // comparison grid brings its last field row into view.
            const comparisonFieldCount = await dataGrid.getComparisonFieldCount();
            expect(comparisonFieldCount).toBeGreaterThan(1);
            await expect(async () => {
              await comparisonGrid.evaluate((grid) => {
                const container = grid.closest('[data-test-subj="dataCascadeScrollContainer"]');
                if (!container) {
                  throw new Error('cascade scroll container not found');
                }
                container.scrollTop +=
                  grid.getBoundingClientRect().bottom - container.getBoundingClientRect().bottom;
              });
              await expect(rowAt(comparisonGrid, comparisonFieldCount - 1)).toBeInViewport();
            }).toPass();

            await dataGrid.exitComparisonMode();
            await expectDocumentsRestored();
          }
        );

        await spaceTest.step('opting out of grouping shows the flat doc table', async () => {
          await page.testSubj.click('discoverEnableCascadeLayoutSwitch');
          await expect(page.testSubj.locator('discoverGroupBySelectionList')).toBeVisible();

          await page.testSubj.click('discoverCascadeLayoutOptOutButton');
          await discover.waitUntilTabIsLoaded();

          await dataGrid.waitForDocTableRendered();
          await expect(discover.getCascadeLayout()).toBeHidden();
        });

        await spaceTest.step(
          're-selecting the group field and switching to classic mode works',
          async () => {
            await page.testSubj.click('discoverEnableCascadeLayoutSwitch');
            await expect(page.testSubj.locator('discoverGroupBySelectionList')).toBeVisible();

            await page.testSubj.click('clientip-cascadeLayoutOptionBtn');
            await discover.waitUntilTabIsLoaded();
            await expect(discover.getCascadeLayout()).toBeVisible();
            await expect(discover.getCascadeLayoutSwitch()).toBeVisible();

            await discover.selectClassicMode();
            await dataGrid.waitForDocTableRendered();
          }
        );
      }
    );
  }
);

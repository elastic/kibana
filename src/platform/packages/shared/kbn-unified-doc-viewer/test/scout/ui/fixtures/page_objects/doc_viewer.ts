/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Locator, ScoutPage } from '@kbn/scout';
import { DataGrid } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';

interface MonacoJsonModel {
  getValue(): string;
}

interface MonacoJsonEnvironment {
  MonacoEnvironment?: {
    monaco?: {
      editor?: {
        getModels: () => MonacoJsonModel[];
      };
    };
  };
}

/**
 * Page object for the unified document viewer flyout that is opened from the
 * data grid (e.g. in Discover). Kept separate from `DataGrid` so grid and
 * doc-viewer concerns stay focused.
 */
export class DocViewer {
  private readonly dataGrid: DataGrid;

  constructor(private readonly page: ScoutPage) {
    this.dataGrid = new DataGrid(page);
  }

  private async readFieldTokenLabels(scope: Locator, limit: number): Promise<string[]> {
    return scope
      .locator('.kbnFieldIcon svg')
      .evaluateAll(
        (icons, max) => icons.slice(0, max).map((icon) => icon.getAttribute('aria-label') ?? ''),
        limit
      );
  }

  async waitForFlyoutOpen() {
    await this.getFlyout().waitFor({ state: 'visible', timeout: 30_000 });
  }

  async openAndWaitForFlyout({ rowIndex }: { rowIndex: number }) {
    await this.dataGrid.openDocumentDetails({ rowIndex });
    await this.waitForFlyoutOpen();
  }

  async copyDirectLink(): Promise<string> {
    await this.page.evaluate(() => navigator.clipboard.writeText(''));
    await this.page.testSubj
      .locator('discoverDocFlyoutShareDirectLink')
      .getByRole('button')
      .click();

    const clipboardValue = await this.page.waitForFunction(async () => {
      return (await navigator.clipboard.readText()) || undefined;
    });
    const sharedUrl = await clipboardValue.jsonValue();

    if (typeof sharedUrl !== 'string') {
      throw new Error('Direct document link was not copied to the clipboard');
    }

    return sharedUrl;
  }

  async close() {
    await this.page.testSubj.click('euiFlyoutCloseButton');
    await this.page.testSubj.waitForSelector('kbnDocViewer', { state: 'hidden' });
  }

  async openTab(tabId: string) {
    await this.page.testSubj.click(`docViewerTab-${tabId}`);
  }

  async openFieldDescription(fieldName: string) {
    await this.openAndWaitForFlyout({ rowIndex: 0 });
    await this.openTab('doc_view_table');

    const flyout = this.page.testSubj.locator('docViewerFlyout');
    const fieldNameCell = flyout.locator(`[data-test-subj="tableDocViewRow-${fieldName}-name"]`);

    await fieldNameCell.waitFor({ state: 'visible' });
    await fieldNameCell.scrollIntoViewIfNeeded();
    await fieldNameCell.click();
    await fieldNameCell.press('Enter');
  }

  getExpandedFieldDescription(fieldName: string): Locator {
    return this.page.testSubj.locator(`fieldDescription-${fieldName}`);
  }

  /** Inner doc-viewer content. Present only while the flyout is open. */
  getFlyout() {
    return this.page.testSubj.locator('kbnDocViewer');
  }

  /**
   * Outer `EuiFlyoutResizable` element wrapping {@link getFlyout}. This is the
   * element carrying the dialog a11y attributes (`role`, `tabindex`,
   * `aria-describedby`, `data-no-focus-lock`) and the keyboard handler.
   */
  getFlyoutContainer(): Locator {
    return this.page.testSubj.locator('docViewerFlyout');
  }

  /**
   * Visually hidden description announced by screen readers. Only rendered for
   * the push flyout, where focus is not trapped.
   */
  getScreenReaderDescription(): Locator {
    return this.page.testSubj.locator('unifiedDocViewerScreenReaderDescription');
  }

  getTab(tabId: string) {
    return this.page.testSubj.locator(`docViewerTab-${tabId}`);
  }

  /**
   * All field-type filter option chips rendered inside the open filter panel.
   * Only meaningful after {@link openFieldTypeFilter} has resolved.
   */
  getFieldTypeFilterOptions(): Locator {
    return this.page.testSubj
      .locator('unifiedDocViewerFieldsTableFieldTypeFilterOptions')
      .locator('[data-test-subj*="typeFilter"]');
  }

  async clickFieldTypeFilterOption(type: string) {
    await this.page.testSubj.click(`typeFilter-${type}`);
  }

  async clearAllFieldTypeFilters() {
    await this.page.testSubj.click('unifiedDocViewerFieldsTableFieldTypeFilterClearAll');
  }

  async toggleHideNullValues() {
    await this.page.testSubj.click('unifiedDocViewerHideNullValuesSwitch');
  }

  /**
   * Pagination control for the document at `pageIndex` in the flyout navigation.
   * Only the currently active document's page control is rendered.
   */
  getNavigationPage(pageIndex: number): Locator {
    return this.page.testSubj.locator(`docViewerFlyoutNavigationPage-${pageIndex}`);
  }

  /**
   * Navigation bar that wraps the page dots. Hidden when the pinned document
   * is filtered out of the current result set.
   */
  getFlyoutNavigation(): Locator {
    return this.page.testSubj.locator('docViewerFlyoutNavigation');
  }

  /**
   * Value cell for a field in the doc-viewer fields table.
   */
  getFieldValue(fieldName: string): Locator {
    return this.page.testSubj
      .locator('docViewerFlyout')
      .locator(`[data-test-subj="tableDocViewRow-${fieldName}-value"]`);
  }

  getFieldSearchInput(): Locator {
    return this.page.testSubj
      .locator('docViewerFlyout')
      .locator('[data-test-subj="unifiedDocViewerFieldsSearchInput"]');
  }

  /**
   * Drag handle of the resizable push flyout. Scoped to the flyout because
   * `euiResizableButton` is a generic EUI test subject.
   */
  getResizeHandle(): Locator {
    return this.page.testSubj
      .locator('docViewerFlyout')
      .locator('[data-test-subj="euiResizableButton"]');
  }

  async getFieldTokens(limit = 10): Promise<string[]> {
    const flyout = this.page.testSubj.locator('docViewerFlyout');
    await flyout.waitFor({ state: 'visible' });
    return this.readFieldTokenLabels(flyout, limit);
  }

  async getRowActionCount(): Promise<number> {
    const flyout = this.page.testSubj.locator('docViewerFlyout');
    await flyout.waitFor({ state: 'visible' });

    return flyout.locator('[data-test-subj*="docTableRowAction"]').count();
  }

  /** JSON editor rendered by the source tab. Use it to gate on that tab being rendered. */
  getJsonCodeEditor(): Locator {
    return this.page.getByLabel('Read only JSON view of an elasticsearch document');
  }

  async getJsonCodeEditorValue(): Promise<string> {
    await this.getJsonCodeEditor().waitFor({ state: 'visible' });

    const raw = await this.page.evaluate(() => {
      const monacoEnv = (window as unknown as MonacoJsonEnvironment).MonacoEnvironment;

      const models = monacoEnv?.monaco?.editor?.getModels() ?? [];
      return models.find((model) => model.getValue().trim().startsWith('{'))?.getValue();
    });

    if (!raw) {
      throw new Error('DocViewer JSON editor model was not found');
    }

    return raw;
  }

  async readJsonFromCodeEditor<T extends Record<string, unknown>>(): Promise<T> {
    const raw = await this.getJsonCodeEditorValue();
    return JSON.parse(raw) as T;
  }

  /**
   * Inside an open document-viewer flyout, type a field name into the search
   * input to filter the fields table
   */
  async findFieldByNameOrValue(name: string) {
    const flyout = this.page.testSubj.locator('docViewerFlyout');
    const searchInput = flyout.locator('[data-test-subj="unifiedDocViewerFieldsSearchInput"]');
    await searchInput.fill(name);
    await expect(searchInput).toHaveValue(name, { timeout: 5_000 });
  }

  async getFieldSearchValue(): Promise<string> {
    return this.page.testSubj
      .locator('docViewerFlyout')
      .locator('[data-test-subj="unifiedDocViewerFieldsSearchInput"]')
      .inputValue();
  }

  async getFieldNameCount(): Promise<number> {
    const flyout = this.page.testSubj.locator('docViewerFlyout');
    await flyout.waitFor({ state: 'visible' });
    // EuiDataGrid measures auto-height rows via ResizeObserver + setTimeout(0).
    // Wait until every mounted virtualized row fits its cell content so the count
    // reflects the settled viewport window rather than the unmeasured default-height pass.
    await this.page.waitForFunction(() => {
      const container = document.querySelector('[data-test-subj="docViewerFlyout"]');
      const virtualized = container?.querySelector(
        '[data-test-subj="UnifiedDocViewerTableGrid"] .euiDataGrid__virtualized'
      );
      if (!virtualized) {
        return true;
      }
      const rows = Array.from(virtualized.querySelectorAll('.euiDataGridRow'));
      if (rows.length === 0) {
        return false;
      }
      return rows.every((row) => {
        const rowHeight = row.getBoundingClientRect().height;
        return Array.from(row.querySelectorAll('.euiDataGridRowCell__content')).every(
          (cellContent) => cellContent.getBoundingClientRect().height <= rowHeight + 2
        );
      });
    });
    return flyout.locator('.kbnDocViewer__fieldName').count();
  }

  getFieldNames(): Locator {
    return this.page.testSubj.locator('docViewerFlyout').locator('.kbnDocViewer__fieldName');
  }

  /**
   * Scrolls the virtualized fields-table grid to its last row. Rows outside the
   * mounted window are absent from the DOM until they are scrolled into view.
   * EuiDataGrid scrolls its virtualized body, and `@kbn/discover-data-grid` the
   * element with the `grid` role, which carries the table's test subject.
   */
  async scrollFieldsTableToBottom() {
    await this.page.testSubj
      .locator('docViewerFlyout')
      .locator(
        '.euiDataGrid__virtualized, [data-test-subj="UnifiedDocViewerTableGrid"][role="grid"]'
      )
      .evaluate((el) => el.scrollTo(0, el.scrollHeight));
  }

  async openFieldTypeFilter() {
    await this.page.testSubj.locator('unifiedDocViewerFieldsTableFieldTypeFilterToggle').click();
    await this.page.testSubj
      .locator('unifiedDocViewerFieldsTableFieldTypeFilterOptions')
      .waitFor({ state: 'visible' });
  }

  async closeFieldTypeFilter() {
    await this.page.testSubj.locator('unifiedDocViewerFieldsTableFieldTypeFilterToggle').click();
    await this.page.testSubj
      .locator('unifiedDocViewerFieldsTableFieldTypeFilterOptions')
      .waitFor({ state: 'hidden' });
  }

  getFieldTypeFilterCountLocator(): Locator {
    return this.page.testSubj.locator('unifiedDocViewerFieldsTableFieldTypeFilterToggle');
  }

  async expectFieldTypeFilterCount(count: string): Promise<void> {
    await expect(this.getFieldTypeFilterCountLocator()).toHaveText(count);
  }

  async clickShowOnlySelectedFieldsSwitch(): Promise<void> {
    await this.page.testSubj.locator('unifiedDocViewerShowOnlySelectedFieldsSwitch').click();
  }

  async expectShowOnlySelectedFields(checked: boolean): Promise<void> {
    await expect(
      this.page.testSubj.locator('unifiedDocViewerShowOnlySelectedFieldsSwitch')
    ).toHaveAttribute('aria-checked', checked ? 'true' : 'false');
  }

  async isSwitchChecked(testSubj: string): Promise<boolean> {
    return (await this.page.testSubj.locator(testSubj).getAttribute('aria-checked')) === 'true';
  }

  /**
   * Pin control for a field, matching only while that field is pinned. The
   * control is always rendered; pinned rows are the ones *without* the
   * `pinAction` class, which marks the hover-only affordance on unpinned rows.
   */
  getPinnedFieldControl(fieldName: string): Locator {
    return this.page.locator(
      `[data-test-subj="unifiedDocViewer_pinControl_${fieldName}"]:not(.kbnDocViewer__fieldsGrid__pinAction)`
    );
  }

  async isFieldPinned(fieldName: string): Promise<boolean> {
    return this.getPinnedFieldControl(fieldName)
      .waitFor({ state: 'attached', timeout: 1_000 })
      .then(() => true)
      .catch(() => false);
  }

  async togglePinAction(fieldName: string) {
    const pinControl = this.page.testSubj.locator(`unifiedDocViewer_pinControl_${fieldName}`);
    const wasPinned = await this.isFieldPinned(fieldName);
    await pinControl.hover();
    await this.page.testSubj
      .locator(`unifiedDocViewer_pinControlButton_${fieldName}`)
      .waitFor({ state: 'visible' });
    await this.page.testSubj.locator(`unifiedDocViewer_pinControlButton_${fieldName}`).click();
    await this.page
      .locator(
        `[data-test-subj="unifiedDocViewer_pinControl_${fieldName}"]${
          wasPinned
            ? '.kbnDocViewer__fieldsGrid__pinAction'
            : ':not(.kbnDocViewer__fieldsGrid__pinAction)'
        }`
      )
      .waitFor({ state: 'attached' });
  }

  /**
   * The grid cell that holds the fields-table content with the given test
   * subject. The field names of `@kbn/discover-data-grid` are row headers.
   */
  private getFieldGridCell(cellTestSubj: string): Locator {
    const flyout = this.page.testSubj.locator('docViewerFlyout');
    return flyout
      .getByRole('gridcell')
      .or(flyout.getByRole('rowheader'))
      .filter({ has: this.page.testSubj.locator(cellTestSubj) });
  }

  /**
   * Hovers a fields-table cell until the given action of the cell shows.
   * EuiDataGrid shows the actions of the hovered cell, while
   * `@kbn/discover-data-grid` shows a trigger that expands into them once the
   * pointer rests on it.
   */
  private async hoverCellAction(cellTestSubj: string, action: Locator) {
    const gridCell = this.getFieldGridCell(cellTestSubj);
    await gridCell.locator(`[data-test-subj="${cellTestSubj}"]`).hover();
    await gridCell
      .locator('[data-test-subj="discoverDataGridCellActionsTrigger"]')
      .or(action)
      .hover();
  }

  /**
   * Inside an open document-viewer flyout, click a cell-level action button
   * for a given field (e.g. `addFilterForValueButton`, `addExistsFilterButton`).
   */
  async clickFieldAction(fieldName: string, actionName: string) {
    const isValueAction = ['addFilterForValueButton', 'addFilterOutValueButton'].includes(
      actionName
    );
    const cellTestSubj = isValueAction
      ? `tableDocViewRow-${fieldName}-value`
      : `tableDocViewRow-${fieldName}-name`;

    const flyout = this.page.testSubj.locator('docViewerFlyout');
    await expect(async () => {
      const cell = flyout.locator(`[data-test-subj="${cellTestSubj}"]`);
      await cell.evaluate((el) => {
        el.scrollIntoView({ block: 'center', inline: 'nearest' });
      });

      const actionBtn = flyout.locator(`[data-test-subj="${actionName}-${fieldName}"]`);
      await this.hoverCellAction(cellTestSubj, actionBtn);
      await actionBtn.click();
    }).toPass({ timeout: 15_000 });
  }

  /**
   * Opens the fields table tab, then clicks a field-level action button
   * (e.g. `toggleColumnButton`, `addExistsFilterButton`) on the field's name cell.
   */
  async clickFieldActionInTable(fieldName: string, actionTestSubj: string) {
    await this.openTab('doc_view_table');

    const flyout = this.page.testSubj.locator('docViewerFlyout');

    await expect(async () => {
      const nameCell = flyout.locator(`[data-test-subj="tableDocViewRow-${fieldName}-name"]`);
      await nameCell.waitFor({ state: 'visible' });
      await nameCell.evaluate((el) => {
        el.scrollIntoView({ block: 'center', inline: 'nearest' });
      });

      const action = flyout.locator(`[data-test-subj="${actionTestSubj}-${fieldName}"]`);
      await this.hoverCellAction(`tableDocViewRow-${fieldName}-name`, action);
      await action.scrollIntoViewIfNeeded();
      await action.click();
    }).toPass({ timeout: 15_000 });
  }

  async toggleColumn(fieldName: string) {
    await this.clickFieldActionInTable(fieldName, 'toggleColumnButton');
  }

  /**
   * Opens the cell popover for a field's name cell, revealing the cell-level
   * actions — unlike {@link openFieldDescription}, which opens the field's
   * description. The expand button belongs to the enclosing grid cell and only
   * mounts while that cell is hovered, so it is resolved from there rather than
   * from the name element nested inside it. In `@kbn/discover-data-grid`, the
   * trigger of the cell's actions opens the cell's details instead.
   */
  async expandFieldNameCell(fieldName: string) {
    await this.openTab('doc_view_table');

    const nameCellTestSubj = `tableDocViewRow-${fieldName}-name`;
    const flyout = this.page.testSubj.locator('docViewerFlyout');
    const nameCell = flyout.locator(`[data-test-subj="${nameCellTestSubj}"]`);
    const gridCell = this.getFieldGridCell(nameCellTestSubj);

    await nameCell.evaluate((el) => {
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
    });

    await gridCell.hover();
    await gridCell
      .locator('[data-test-subj="euiDataGridCellExpandButton"]')
      .or(gridCell.locator('[data-test-subj="discoverDataGridCellActionsTrigger"]'))
      .or(gridCell.getByRole('button', { name: 'Expand cell' }))
      .click();

    await this.page.testSubj
      .locator('euiDataGridExpansionPopover')
      .or(this.page.testSubj.locator('discoverDataGridCellDetails'))
      .waitFor({ state: 'visible' });
  }

  async openSurroundingDocuments(rowIndex: number) {
    await this.openAndWaitForFlyout({ rowIndex });
    await this.page.testSubj
      .locator('docViewerFlyout')
      .getByLabel('View surrounding documents')
      .click();
  }

  async openSingleDocument(rowIndex: number) {
    await this.openAndWaitForFlyout({ rowIndex });
    await this.page.testSubj.locator('docViewerFlyout').getByLabel('View single document').click();
    await this.page.testSubj.locator('doc-hit').waitFor({ state: 'visible' });
  }
}

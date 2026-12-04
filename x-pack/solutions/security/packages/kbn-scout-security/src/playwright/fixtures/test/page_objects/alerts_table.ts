/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { euiSelectors } from '@kbn/scout';
import type { ScoutPage, Locator } from '@kbn/scout';
import { expect } from '../../../../../ui';

const PAGE_URL = 'security/alerts';

// The alerts page persists its table state in local storage under the `id` it passes to the shared
// alerts table: `detection-engine-alert-table-<tableId>-<viewMode>`.
const ALERTS_TABLE_STATE_STORAGE_KEY = 'detection-engine-alert-table-alerts-page-gridView';

export class AlertsTablePage {
  public detectionsAlertsWrapper: Locator;
  public alertRow: Locator;
  public alertsTable: Locator;
  public contextMenuButton: Locator;
  public actionsContextMenu: Locator;
  public runWorkflowMenuItem: Locator;
  public workflowPanel: Locator;
  public executeWorkflowButton: Locator;
  public bulkRunWorkflowMenuItem: Locator;
  public bulkWorkflowPanel: Locator;
  public selectedShowBulkActionsButton: Locator;
  public bulkAddToChatMenuItem: Locator;
  public selectAllAlertsButton: Locator;
  public bulkActionsHeaderCheckbox: Locator;

  constructor(private readonly page: ScoutPage) {
    this.detectionsAlertsWrapper = this.page.testSubj.locator('alerts-by-rule-table');
    this.alertsTable = this.page.testSubj.locator('alertsTableIsLoaded'); // Search for loaded Alerts table
    this.alertRow = this.page.testSubj
      .locator('alertsTableIsLoaded')
      .locator(euiSelectors.dataGrid.ROW_SELECTOR);
    this.contextMenuButton = this.page.testSubj.locator('timeline-context-menu-button');
    this.actionsContextMenu = this.page.testSubj.locator('actions-context-menu');
    this.runWorkflowMenuItem = this.page.testSubj.locator('run-workflow-action');
    this.workflowPanel = this.page.testSubj.locator('alert-workflow-context-menu-panel');
    this.executeWorkflowButton = this.page.testSubj.locator('run-workflow-execute-button');
    this.bulkRunWorkflowMenuItem = this.page.testSubj.locator('bulk-run-alert-workflow-action');
    this.bulkWorkflowPanel = this.page.testSubj.locator('bulk-alert-workflow-context-menu-panel');
    this.selectedShowBulkActionsButton = this.page.testSubj.locator(
      'selectedShowBulkActionsButton'
    );
    this.bulkAddToChatMenuItem = this.page.testSubj.locator('bulk-add-to-chat');
    this.selectAllAlertsButton = this.page.testSubj.locator('selectAllAlertsButton');
    this.bulkActionsHeaderCheckbox = this.page.testSubj.locator('bulk-actions-header');
  }

  /**
   * Opens the alerts page, optionally restricting the alerts table to `visibleColumns` (field names)
   * so that columns the ~16 defaults would push outside the horizontally virtualized viewport are
   * rendered on first paint.
   *
   * `visibleColumns` only picks among the table's default columns. `columns` replaces them, for a
   * field that isn't a default column (e.g. `service.name`); they are all visible.
   */
  async navigate({
    visibleColumns,
    columns,
  }: { visibleColumns?: string[]; columns?: string[] } = {}) {
    const state = columns
      ? { columns: columns.map((id) => ({ id })), visibleColumns: columns }
      : visibleColumns
        ? { visibleColumns }
        : undefined;
    if (state) {
      await this.page.addInitScript(
        ({ key, value }) => {
          window.localStorage.setItem(key, JSON.stringify(value));
        },
        { key: ALERTS_TABLE_STATE_STORAGE_KEY, value: state }
      );
    }
    await this.page.gotoApp(PAGE_URL);
  }

  async openAlertContextMenu(ruleName: string) {
    await this.alertsTable.waitFor({ state: 'visible' });
    const ruleNameCell = this.alertsTable.getByTestId('ruleName').filter({ hasText: ruleName });

    await expect(
      ruleNameCell,
      `Alert with rule '${ruleName}' is not displayed in the alerts table`
    ).toHaveCount(1);

    const row = ruleNameCell.locator('xpath=ancestor::div[contains(@class,"euiDataGridRow")]');
    await row.getByTestId('timeline-context-menu-button').click();
  }

  async expandAlertDetailsFlyout(ruleName: string) {
    await this.alertsTable.waitFor({ state: 'visible' });
    // 1. Find the rule name cell (unique per alert)
    const ruleNameCell = this.alertsTable.getByTestId('ruleName').filter({ hasText: ruleName });

    await expect(
      ruleNameCell,
      `Alert with rule '${ruleName}' is not displayed in the alerts table`
    ).toHaveCount(1);

    // 2. Climb up to the DataGrid row
    const row = ruleNameCell.locator('xpath=ancestor::div[contains(@class,"euiDataGridRow")]');

    // 3. Click expand button in the row
    await row.getByTestId('expand-event').click();
  }

  /**
   * Opens the document flyout for the first alert whose rule-name cell matches.
   * Use when one rule can emit multiple alerts (`expandAlertDetailsFlyout` requires exactly one).
   */
  async expandFirstAlertDetailsFlyout(ruleName: string, timeout = 60_000) {
    await this.alertsTable.waitFor({ state: 'visible', timeout });
    const matchingCells = this.alertsTable.getByTestId('ruleName').filter({ hasText: ruleName });
    // One rule can emit several alerts; open the first matching row.
    // eslint-disable-next-line playwright/no-nth-methods
    const firstCell = matchingCells.first();
    await firstCell.waitFor({ state: 'visible', timeout });
    const row = firstCell.locator('xpath=ancestor::div[contains(@class,"euiDataGridRow")]');
    await row.getByTestId('expand-event').click();
  }

  async clickRuleName(ruleName: string) {
    await this.alertsTable.waitFor({ state: 'visible' });
    // The rule column renders the rule name as a link (data-test-subj="ruleName"); filtered by the
    // (unique) rule name, so the link resolves to a single row.
    const ruleNameLink = this.alertsTable.getByTestId('ruleName').filter({ hasText: ruleName });
    await ruleNameLink.waitFor({ state: 'visible' });
    await ruleNameLink.click();
  }

  /** Requires `source.ip` / `destination.ip` to be visible, see `navigate`'s `visibleColumns`. */
  async clickNetworkIpCell(ip: string) {
    await this.alertsTable.waitFor({ state: 'visible' });
    const ipCell = this.alertsTable.getByTestId('network-details').filter({ hasText: ip });
    await expect(ipCell, `IP '${ip}' is not displayed in the alerts table`).toBeVisible();
    await ipCell.click();
  }

  private async activateGridCellLink(link: Locator) {
    // EUI Data Grid requires entering cell interaction mode before nested links receive clicks.
    const gridCell = link.locator('xpath=ancestor::*[@role="gridcell"]');
    await gridCell.focus();
    await gridCell.press('Enter');
    await link.click();
  }

  async clickHostNameCell(hostName: string) {
    await this.alertsTable.waitFor({ state: 'visible' });
    // `host.name` renders one clickable cell per alert row, so scope to the first data row to stay
    // unambiguous when several alerts share the same host (clicking any of them opens the same host
    // flyout). EUI tags each cell with `data-gridcell-row-index` (data rows start at 0).
    const hostCell = this.alertsTable
      .locator('[data-gridcell-row-index="0"]')
      .getByTestId('host-details-button')
      .filter({ hasText: hostName });
    // `host.name` sits mid-grid and EUI horizontally virtualizes columns, so the cell isn't mounted
    // until scrolled into view. Scroll the virtualized body right in steps until it mounts. EUI's
    // react-window scroll container exposes no stable data-test-subj, so the `.euiDataGrid__virtualized`
    // class is a deliberate, documented exception (same approach as `clickNetworkIpCell`).
    const virtualized = this.alertsTable.locator('.euiDataGrid__virtualized');
    await expect
      .poll(
        async () => {
          if ((await hostCell.count()) > 0) return true;
          await virtualized.evaluate((el) => el.scrollBy({ left: 500 }));
          return false;
        },
        { timeout: 20_000, intervals: [250] }
      )
      .toBe(true);
    await this.activateGridCellLink(hostCell);
  }

  async clickUserNameCell(userName: string) {
    await this.alertsTable.waitFor({ state: 'visible' });
    // `user.name` renders one clickable cell per alert row; scope to the first data row.
    const userCell = this.alertsTable
      .locator('[data-gridcell-row-index="0"]')
      .getByTestId('users-link-anchor')
      .filter({ hasText: userName });
    // `user.name` sits mid-grid and EUI horizontally virtualizes columns, so the cell isn't mounted
    // until scrolled into view. Scroll the virtualized body right in steps until it mounts.
    const virtualized = this.alertsTable.locator('.euiDataGrid__virtualized');
    await expect
      .poll(
        async () => {
          if ((await userCell.count()) > 0) return true;
          await virtualized.evaluate((el) => el.scrollBy({ left: 500 }));
          return false;
        },
        { timeout: 20_000, intervals: [250] }
      )
      .toBe(true);
    await this.activateGridCellLink(userCell);
  }

  async clickServiceNameCell(serviceName: string) {
    await this.alertsTable.waitFor({ state: 'visible' });
    const serviceCell = this.alertsTable
      .locator('[data-gridcell-row-index="0"]')
      .getByTestId('service-link-anchor')
      .filter({ hasText: serviceName });
    // Same horizontal virtualization as `clickHostNameCell`: scroll right until the cell mounts.
    const virtualized = this.alertsTable.locator('.euiDataGrid__virtualized');
    await expect
      .poll(
        async () => {
          if ((await serviceCell.count()) > 0) return true;
          await virtualized.evaluate((el) => el.scrollBy({ left: 500 }));
          return false;
        },
        { timeout: 20_000, intervals: [250] }
      )
      .toBe(true);
    await this.activateGridCellLink(serviceCell);
  }

  async waitForDetectionsAlertsWrapper() {
    // Increased timeout to 20 seconds because this page sometimes takes longer to load
    return this.detectionsAlertsWrapper.waitFor({ state: 'visible', timeout: 20_000 });
  }

  /**
   * Open the alert's row context menu and click "Add rule exception". Used by
   * tests that exercise the exception flyout end-to-end (e.g. bulk-close
   * regressions).
   */
  async openAddRuleException(ruleName: string) {
    await this.openAlertContextMenu(ruleName);
    await this.page.testSubj.locator('add-exception-menu-item').click();
  }

  async waitForRuleAlert(ruleName: string) {
    const cell = this.alertsTable.getByTestId('ruleName').filter({ hasText: ruleName });
    await expect(cell).toBeVisible({ timeout: 60_000 });
    return cell;
  }

  async checkAlertRowCheckbox(ruleName: string) {
    const cell = this.alertsTable.getByTestId('ruleName').filter({ hasText: ruleName });
    const row = cell.locator('xpath=ancestor::div[contains(@class,"euiDataGridRow")]');
    await row.getByRole('checkbox').check();
  }
}

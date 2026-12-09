/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { APP_LOAD_TIMEOUT_MS } from '@kbn/scout-security';
import type { Locator, ScoutPage, SecurityPageObjects } from '@kbn/scout-security';

const ENDPOINTS_APP_PATH = 'security/administration/endpoints';
// Two global-search options link to ENDPOINTS_APP_PATH ("Assets / Endpoints" and its child page); this label picks the child.
const ENDPOINTS_SEARCH_OPTION_LABEL = 'Assets / Endpoints / Endpoints';

/**
 * Endpoint list (Manage > Endpoints). Actions only; the spec asserts.
 */
export class EndpointListPage {
  readonly table: Locator;
  readonly total: Locator;
  readonly respondMenuItem: Locator;
  readonly rowActionsMenu: Locator;
  readonly releaseMenuItem: Locator;
  readonly reassignPolicyMenuItem: Locator;
  /** Respond inside the open row action menu, so a `console` subject elsewhere on the page does not match. */
  readonly respondInRowActionsMenu: Locator;

  constructor(private readonly page: ScoutPage) {
    this.table = this.page.testSubj.locator('endpointListTable');
    this.total = this.page.testSubj.locator('endpointListTableTotal');
    this.respondMenuItem = this.page.testSubj.locator('console');
    this.rowActionsMenu = this.page.testSubj.locator('tableRowActionsMenuPanel');
    this.releaseMenuItem = this.rowActionsMenu.getByTestId('unIsolateLink');
    this.reassignPolicyMenuItem = this.rowActionsMenu.getByTestId('agentPolicyReassignLink');
    this.respondInRowActionsMenu = this.rowActionsMenu.getByTestId('console');
  }

  /** Opens the list; `query` is passed as the `sort_field` / `sort_direction` URL params. */
  async goto(query?: { sortField: string; sortDirection: 'asc' | 'desc' }): Promise<void> {
    // Until the user privileges and the list init (metadata list, then the search-bar
    // fields) finish, the page shows "Loading Endpoint Management" and no table. A cold
    // first load in CI is slow, so the table gets the suite's app-load budget.
    await this.page.gotoApp(ENDPOINTS_APP_PATH, {
      params: query
        ? { sort_field: query.sortField, sort_direction: query.sortDirection }
        : undefined,
      readyWhen: this.table,
      readyTimeout: APP_LOAD_TIMEOUT_MS,
    });
  }

  /**
   * Opens the list through the global search, without a page load, so in-memory state such
   * as a running response console survives the navigation.
   */
  async openFromGlobalSearch(
    chrome: SecurityPageObjects['chrome'],
    spaceId: string
  ): Promise<void> {
    const spacePath = spaceId === 'default' ? '' : `/s/${spaceId}`;
    await chrome.openSearch();
    await chrome.search('endpoints');
    await chrome
      .getSearchOptionByUrl(`${spacePath}/app/${ENDPOINTS_APP_PATH}`)
      .filter({ hasText: ENDPOINTS_SEARCH_OPTION_LABEL })
      .click();
    await this.table.waitFor({ state: 'visible', timeout: APP_LOAD_TIMEOUT_MS });
  }

  /** Pauses the list's 10s auto-refresh so no later poll can overwrite a newer sorted response. */
  async pauseAutoRefresh(): Promise<void> {
    // The read-only "Auto refresh" field has the same accessible name; the role picks its prepend button.
    await this.page.getByRole('button', { name: 'Auto refresh' }).click();
    const refreshToggle = this.page.testSubj.locator('superDatePickerToggleRefreshButton');
    if ((await refreshToggle.getAttribute('aria-checked')) === 'true') {
      await refreshToggle.click();
    }
    await refreshToggle.and(this.page.getByRole('switch', { checked: false })).waitFor();
    await this.page.keyboard.press('Escape');
    await refreshToggle.waitFor({ state: 'hidden' });
  }

  /** The table row whose hostname cell links to `hostname`. */
  rowFor(hostname: string): Locator {
    return this.table.getByRole('row').filter({
      has: this.page.testSubj.locator('hostnameCellLink').filter({ hasText: hostname }),
    });
  }

  /**
   * The sortable column header for `field`. EUI names it `tableHeaderCell_<field>_<column index>`;
   * the prefix match keeps it independent of the column order.
   */
  sortableHeader(field: string): Locator {
    return this.table.locator(`[data-test-subj^="tableHeaderCell_${field}_"]`);
  }

  agentStatusFor(hostname: string): Locator {
    return this.rowFor(hostname).getByTestId('rowHostStatus-agentStatus');
  }

  /** The policy name in the row for `hostname`, shown inside the policy link or as plain text. */
  policyNameFor(hostname: string): Locator {
    return this.rowFor(hostname).getByTestId('policyNameCellLink-displayContent');
  }

  /** The link to the policy in the row for `hostname`; absent when the user cannot read policies. */
  policyLinkFor(hostname: string): Locator {
    return this.rowFor(hostname).getByTestId('policyNameCellLink-link');
  }

  /** The `rev. N` label of the policy the host reports applied, in the row for `hostname`. */
  policyRevisionFor(hostname: string): Locator {
    return this.rowFor(hostname).getByTestId('policyNameCellLink-revision');
  }

  /** The policy status (for example "Success") in the row for `hostname`. */
  policyStatusFor(hostname: string): Locator {
    return this.rowFor(hostname).getByTestId('policyStatusCellLink');
  }

  /** The Out-of-date indicator in the row for `hostname`; shown while the host runs an older revision. */
  policyOutOfDateFor(hostname: string): Locator {
    return this.rowFor(hostname).getByTestId('policyNameCellLink-outdatedMsg');
  }

  /** Every anchor in the policy cell of the row for `hostname`, with or without an `href`. */
  policyCellAnchorsFor(hostname: string): Locator {
    // A tag selector on purpose: `getByRole('link')` misses an `<a>` without `href`.
    return this.rowFor(hostname).getByTestId('policyNameCellLink').locator('a');
  }

  policyNotFoundMessageFor(hostname: string): Locator {
    return this.rowFor(hostname).getByTestId('policyNameCellLink-policyNotFoundMsg');
  }

  /** The action status badge (for example "Isolated") in the row for `hostname`; absent when the host has none. */
  actionStatusesFor(hostname: string): Locator {
    return this.rowFor(hostname).getByTestId('rowHostStatus-actionStatuses');
  }

  async openRowActions(hostname: string): Promise<void> {
    await this.rowFor(hostname).getByTestId('endpointTableRowActions').click();
  }

  /** Opens the row action menu for `hostname` and chooses Respond. */
  async openResponder(hostname: string): Promise<void> {
    await this.rowFor(hostname).getByTestId('endpointTableRowActions').click();
    await this.respondMenuItem.click();
  }
}

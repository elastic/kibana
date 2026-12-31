/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Locator, ScoutPage } from '@kbn/scout';
// Import from the specific action file (not the `actions` barrel) so we keep
// compile-time coupling to the production id without pulling the barrel's
// React/EUI action modules into the Node-side Playwright config load.
import { OPEN_IN_DISCOVER_EPISODE_ACTION_ID } from '@kbn/alerting-v2-episodes-ui/actions/open_in_discover';
import type { AlertingMountConfig } from './alerting_mount_config';

/**
 * Drives the Alerts (episodes) list page. Episode row actions are rendered as
 * UnifiedDataTable leading controls. Editors get enough write actions that
 * they collapse into the overflow actions menu.
 */
export class AlertEpisodesListPage {
  public readonly pageContainer: Locator;
  public readonly tableToolbar: Locator;
  public readonly itemCount: Locator;
  public readonly kpisAlertsPanel: Locator;
  public readonly kpisAlertActionsPanel: Locator;
  public readonly histogramPanel: Locator;
  public readonly histogramChart: Locator;
  public readonly tagsFilterButton: Locator;
  public readonly tagsFilterSearch: Locator;
  public readonly searchInput: Locator;
  /** Inline "Open in Discover" leading control. */
  public readonly openInDiscoverRowControl: Locator;
  /**
   * Overflow row actions ("Additional actions") menu. Episode actions are
   * wrapped in the UnifiedDataTable "actions" control column, so the overflow
   * button is `unifiedDataTable_additionalRowControl_actionsMenu`. It only
   * appears when more mutating actions are available than fit inline (editors).
   */
  public readonly rowActionsMenuButton: Locator;
  /** Rule summary flyout opened from a row's rule name. */
  public readonly ruleSummaryFlyout: Locator;
  public readonly ruleSummaryFlyoutCloseButton: Locator;
  /** Alert details flyout opened from a Universal alert row. */
  public readonly episodeDetailsFlyout: Locator;
  public readonly showFullRunbookLink: Locator;
  /** Full runbook flyout, stacked on top of the alert details in their history group. */
  public readonly fullRunbookFlyout: Locator;
  public readonly fullRunbookFlyoutBackButton: Locator;
  public readonly fullRunbookFlyoutCloseButton: Locator;

  constructor(
    private readonly page: ScoutPage,
    private readonly mountConfig: AlertingMountConfig
  ) {
    this.pageContainer = this.page.testSubj.locator('alertingV2AlertsListPage');
    this.tableToolbar = this.page.testSubj.locator('unifiedDataTableToolbar');
    this.itemCount = this.page.testSubj.locator('alertEpisodesItemCount');
    this.kpisAlertsPanel = this.page.testSubj.locator('episodesKpisAlertsPanel');
    this.kpisAlertActionsPanel = this.page.testSubj.locator('episodesKpisAlertActionsPanel');
    this.histogramPanel = this.page.testSubj.locator('episodesHistogramPanel');
    this.histogramChart = this.page.testSubj.locator('unifiedHistogramChart');
    this.tagsFilterButton = this.page.testSubj.locator('episodesFilterBar-tags-button');
    this.tagsFilterSearch = this.page.getByPlaceholder('Search alert and rule tags…');
    this.searchInput = this.page.testSubj.locator('episodesFilterBar-search');
    this.openInDiscoverRowControl = this.page.testSubj.locator(
      `unifiedDataTable_rowControl_${OPEN_IN_DISCOVER_EPISODE_ACTION_ID}`
    );
    this.rowActionsMenuButton = this.page.testSubj.locator(
      'unifiedDataTable_additionalRowControl_actionsMenu'
    );
    this.ruleSummaryFlyout = this.page.testSubj.locator('ruleSummaryFlyout');
    this.ruleSummaryFlyoutCloseButton = this.ruleSummaryFlyout.getByTestId('euiFlyoutCloseButton');
    this.episodeDetailsFlyout = this.page.testSubj.locator('alertingV2EpisodeFlyout');
    this.showFullRunbookLink = this.episodeDetailsFlyout.getByTestId(
      'alertingV2EpisodeRunbookShowFullGuide'
    );
    this.fullRunbookFlyout = this.page.testSubj.locator('alertingV2EpisodeRunbookFlyout');
    this.fullRunbookFlyoutBackButton =
      this.fullRunbookFlyout.getByTestId('euiFlyoutMenuBackButton');
    this.fullRunbookFlyoutCloseButton = this.fullRunbookFlyout.getByTestId('euiFlyoutCloseButton');
  }

  ruleNameLink(ruleName: string): Locator {
    return this.page.testSubj.locator('episodeRuleCellNameLink').filter({ hasText: ruleName });
  }

  /** Opens the alert details flyout from the row of the given rule's alert. */
  async openEpisodeDetails(ruleName: string): Promise<void> {
    await this.page
      .getByRole('row')
      .filter({ has: this.ruleNameLink(ruleName) })
      .getByTestId('docTableExpandToggleColumn')
      .click();
  }

  async goto() {
    await this.page.gotoApp(`${this.mountConfig.appRoute}${this.mountConfig.paths.alerts}`);
  }

  async openTagsFilter(): Promise<void> {
    await this.tagsFilterButton.click();
    // The listbox role is absent when there are no tag options; the search
    // field is the popover's stable mount signal.
    await this.tagsFilterSearch.waitFor({ state: 'visible' });
  }

  async searchTagsFilter(query: string): Promise<void> {
    await this.tagsFilterSearch.fill(query);
  }

  async searchEpisodes(query: string): Promise<void> {
    await this.searchInput.fill(query);
  }

  tagFilterOption(tag: string): Locator {
    return this.page.testSubj.locator(`episodesFilterBar-tags-popover-option-${tag}`);
  }

  /** Searches the tags filter for `tag` and selects it once the option shows up. */
  async selectTagFilterOption(tag: string): Promise<void> {
    await this.searchTagsFilter(tag);
    await this.tagFilterOption(tag).click();
  }

  async closeTagsFilter(): Promise<void> {
    await this.page.keyboard.press('Escape');
    await this.tagsFilterSearch.waitFor({ state: 'hidden' });
  }
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ContentListWrapper } from '@kbn/scout';
import type { Locator, ScoutPage } from '@kbn/scout';
import { UI_SLOW_RENDER_TIMEOUT_MS } from '../../../constants';
import type { AlertingMountConfig } from './alerting_mount_config';

export class RulesListPage {
  public readonly tagsFilterButton: Locator;
  public readonly tagsFilterSearch: Locator;
  public readonly selectAllRulesButton: Locator;
  public readonly bulkActionsButton: Locator;
  public readonly bulkDisableMenuItem: Locator;
  public readonly rulesListTable: Locator;
  public readonly ruleSummaryFlyout: Locator;
  public readonly contentList: ContentListWrapper;
  /** Header "Create rule" split button; hidden for read-only users. */
  public readonly createRuleButton: Locator;
  /** The "Create rule" options flyout opened from the header button. */
  public readonly createOptionsFlyout: Locator;
  /** "What do you want to measure?" input of the create rule flyout (unified rule creation flag). */
  public readonly createRuleSearchInput: Locator;
  /** "Send to Agent" button in the footer of the create rule search dropdown. */
  public readonly createRuleSendToAgentButton: Locator;
  /** A builder shortcut below the create rule search, by option id. */
  public createRuleShortcut(optionId: 'threshold' | 'sequence' | 'esql'): Locator {
    const suffix = { threshold: 'Threshold', sequence: 'Sequence', esql: 'Esql' }[optionId];
    return this.page.testSubj.locator(`ruleCreateShortcut${suffix}`);
  }

  /** The maximize button of the EUI menu of the create options flyout. */
  public readonly createOptionsFlyoutMaximizeButton: Locator;

  /** The close button of the EUI menu of the create options flyout. */
  public readonly createOptionsFlyoutCloseButton: Locator;

  /** A result of the create rule search dropdown, by section and item id. */
  public createRuleSearchItem(sectionId: string, itemId: string): Locator {
    return this.page.testSubj.locator(`ruleCreateSearchItem-${sectionId}-${itemId}`);
  }
  /** Heading tab linking to the classic (v1) Rules page; hidden without v1 read access. */
  public readonly v1RulesTab: Locator;
  /** Heading tab for this (v2) Rules page; hidden alongside v1RulesTab when only one would show. */
  public readonly v2RulesTab: Locator;

  constructor(
    private readonly page: ScoutPage,
    private readonly mountConfig: AlertingMountConfig
  ) {
    this.tagsFilterButton = this.page.testSubj.locator('rulesListTagsFilter');
    this.tagsFilterSearch = this.page.testSubj.locator('rulesListTagsFilterSearch');
    this.selectAllRulesButton = this.page.testSubj.locator('selectAllRulesButton');
    this.bulkActionsButton = this.page.testSubj.locator('bulkActionsButton');
    this.bulkDisableMenuItem = this.page.testSubj.locator('bulkDisableRules');
    this.rulesListTable = this.page.testSubj.locator('rulesListTable');
    this.ruleSummaryFlyout = this.page.testSubj.locator('ruleSummaryFlyout');
    this.contentList = new ContentListWrapper(this.page);
    this.createRuleButton = this.page.testSubj.locator('createRuleButton');
    this.createOptionsFlyout = this.page.testSubj.locator('ruleCreateOptionsFlyout');
    this.createRuleSearchInput = this.page.testSubj.locator('ruleCreateSearchInput');
    this.createOptionsFlyoutMaximizeButton = this.createOptionsFlyout.locator(
      '[data-test-subj="euiFlyoutMenuMaximizeButton"]'
    );
    this.createOptionsFlyoutCloseButton = this.createOptionsFlyout.locator(
      '[data-test-subj="euiFlyoutCloseButton"]'
    );
    this.createRuleSendToAgentButton = this.page.testSubj.locator('ruleCreateSearchSendToAgent');
    this.v1RulesTab = this.page.testSubj.locator('v1RulesTab');
    this.v2RulesTab = this.page.testSubj.locator('v2RulesTab');
  }

  async goto() {
    await this.page.gotoApp(`${this.mountConfig.appRoute}${this.mountConfig.paths.rules}`);
  }

  async scrollRulesListBy(deltaY: number): Promise<void> {
    await this.rulesListTable.hover();
    await this.page.mouse.wheel(0, deltaY);
  }

  tagsFilterOption(tag: string) {
    return this.page.testSubj.locator(`rulesListTagsFilterOption-${tag}`);
  }

  rowCheckbox(ruleId: string) {
    return this.page.testSubj.locator(`checkboxSelectRow-${ruleId}`);
  }

  ruleNameLink(ruleId: string) {
    return this.page.testSubj.locator(`ruleNameLink-${ruleId}`);
  }

  enabledSwitch(ruleId: string) {
    return this.page.testSubj.locator(`ruleEnabledSwitch-${ruleId}`);
  }

  /** Read-only status badge shown in place of the enabled switch for users without write privilege. */
  enabledBadge(ruleId: string) {
    return this.page.testSubj.locator(`ruleEnabledBadge-${ruleId}`);
  }

  quickEditButton(ruleId: string) {
    return this.page.testSubj.locator(`quickEditRule-${ruleId}`);
  }

  /**
   * Opens the Tags filter popover, selects one tag, and closes the popover.
   * Tag aggregation runs server-side under RBAC, so the option can take longer
   * than the default assertion budget to appear the first time.
   */
  async filterBySingleTag(tag: string) {
    await this.tagsFilterButton.click();
    await this.tagsFilterSearch.fill(tag);
    const option = this.tagsFilterOption(tag);
    await option.waitFor({ state: 'visible', timeout: UI_SLOW_RENDER_TIMEOUT_MS });
    await option.click();
    await this.tagsFilterButton.click();
  }
}

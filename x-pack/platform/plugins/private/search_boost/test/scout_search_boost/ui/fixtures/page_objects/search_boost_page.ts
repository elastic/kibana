/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Locator, ScoutPage } from '@kbn/scout';
import { escapeRegExp } from 'lodash';
import type { BoostProfileType } from '../../../../../common/types';
import { getProfilePath, getRulePath } from '../../../../../public/links';

type BoostTab = 'rules' | 'profiles';

export class SearchBoostPage {
  readonly dataManagementNavItem: Locator;
  readonly dataManagementPanel: Locator;
  readonly esqlViewsNavItem: Locator;
  readonly searchBoostNavItem: Locator;
  readonly description: Locator;
  readonly rulesTable: Locator;
  readonly profilesTable: Locator;
  readonly searchBox: Locator;
  readonly headerTitle: Locator;
  readonly ruleSettings: Locator;
  readonly matchesTable: Locator;
  readonly profileRulesTable: Locator;
  readonly dataStreamFlyout: Locator;
  readonly projectDefaults: Locator;
  readonly matchesPopover: Locator;
  readonly deleteRuleModal: Locator;
  readonly deleteProfileModal: Locator;

  constructor(private readonly page: ScoutPage) {
    this.dataManagementNavItem = page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Data management' });
    this.dataManagementPanel = page.getByRole('region', {
      name: 'Side panel for Data management',
    });
    this.esqlViewsNavItem = this.dataManagementPanel.getByRole('link', { name: 'ES|QL Views' });
    this.searchBoostNavItem = this.dataManagementPanel.getByRole('link', {
      name: /^Search boost/,
    });
    this.description = page.getByTestId('appHeaderDescription');
    this.rulesTable = page.getByTestId('searchBoostRulesTable');
    this.profilesTable = page.getByTestId('searchBoostProfilesTable');
    this.searchBox = page.getByTestId('contentListToolbar-searchBox');
    this.headerTitle = page.getByTestId('appHeaderTitle');
    this.ruleSettings = page.getByTestId('searchBoostRuleSettings');
    this.matchesTable = page.getByTestId('searchBoostMatchesTable');
    this.profileRulesTable = page.getByTestId('searchBoostProfileRulesTable');
    this.dataStreamFlyout = page.getByTestId('dataStreamDetailPanel');
    this.projectDefaults = page.getByTestId('searchBoostProjectDefaults');
    // The popover's own test subject stays on its anchor; the panel is in a portal.
    this.matchesPopover = page.getByTestId('searchBoostMatchesPopoverList');
    this.deleteRuleModal = page.getByTestId('searchBoostDeleteRuleModal');
    this.deleteProfileModal = page.getByTestId('searchBoostDeleteProfileModal');
  }

  async gotoHome() {
    await this.page.gotoApp('home');
    await this.dataManagementNavItem.waitFor();
  }

  async openDataManagementNav() {
    await this.dataManagementNavItem.click();
    await this.dataManagementPanel.waitFor();
  }

  async gotoTab(tab: BoostTab) {
    await this.page.gotoApp(`management/data/search_boost/${tab}`);
    await (tab === 'rules' ? this.rulesTable : this.profilesTable).waitFor();
  }

  async gotoDetails(tab: BoostTab, name: string) {
    const path = tab === 'rules' ? getRulePath(name) : getProfilePath(name);
    await this.page.gotoApp(`management/data/search_boost${path}`);
  }

  setting(section: Locator, id: string) {
    return section.getByTestId(`searchBoostSetting-${id}`);
  }

  matchLink(name: string) {
    return this.matchesTable
      .getByTestId('searchBoostMatchName')
      .filter({ hasText: new RegExp(`^${escapeRegExp(name)}$`) });
  }

  /** Lists only what matches, so other rules or profiles on the stack can't push it to another page. */
  async search(text: string) {
    await this.searchBox.fill(text);
  }

  /** The profile shown on the project default card of the given type. */
  projectDefaultValue(type: BoostProfileType) {
    return this.projectDefaults.getByTestId(`searchBoostProjectDefaultValue-${type}`);
  }

  /** The badge with what the project default of the given type applies to. */
  projectDefaultCount(type: BoostProfileType) {
    return this.projectDefaults.getByTestId(`searchBoostProjectDefaultCount-${type}`);
  }

  /** The item for the given name in the open matches popover. */
  matchesPopoverItem(name: string) {
    return this.matchesPopover
      .getByTestId('searchBoostMatchesPopoverItem')
      .filter({ has: this.page.getByText(name, { exact: true }) });
  }

  /** Opens the delete modal of the given rule or profile from its row. */
  async openDelete(table: Locator, name: string) {
    await this.row(table, name)
      .getByTestId(/^searchBoostDelete(Rule|Profile)$/)
      .click();
  }

  /** Opens the delete modal from the overflow menu of a details page's header. */
  async openHeaderDelete() {
    await this.page.getByTestId('app-menu-overflow-button').click();
    await this.page.getByTestId(/^searchBoostDetailsDelete(Rule|Profile)$/).click();
  }

  /** The table row of the given rule or profile. */
  row(table: Locator, name: string) {
    return table.getByRole('row').filter({
      has: this.page
        .getByTestId(/^searchBoost(Rule|Profile)Link$/)
        .filter({ hasText: new RegExp(`^${escapeRegExp(name)}$`) }),
    });
  }
}

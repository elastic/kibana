/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Locator, ScoutPage } from '@kbn/scout';
import { escapeRegExp } from 'lodash';
import type { FieldAccess } from '../../../../../common/profile_restrictions';
import type { BoostProfileType } from '../../../../../common/types';
import { getProfilePath, getRulePath } from '../../../../../public/links';

type BoostTab = 'rules' | 'profiles';

interface IndicesProfileForm {
  name: string;
  /** Left out when the boost fields are read-only. */
  minBoost?: number;
  maxBoost?: number;
}

interface RuleForm {
  name: string;
  profile: string;
  indexPattern: string;
}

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
  readonly updateProfileModal: Locator;
  readonly profileFlyout: Locator;
  readonly ruleFlyout: Locator;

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
    this.updateProfileModal = page.getByTestId('searchBoostUpdateProfileModal');
    this.profileFlyout = page.getByTestId('searchBoostProfileFlyout');
    this.ruleFlyout = page.getByTestId('searchBoostRuleFlyout');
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

  /** The card of the project default of the given type. */
  projectDefaultCard(type: BoostProfileType) {
    return this.projectDefaults.getByTestId(`searchBoostProjectDefault-${type}`);
  }

  /** The flyout that edits the project default of the given type. */
  projectDefaultFlyout(type: BoostProfileType) {
    return this.page.getByTestId(`searchBoostProjectDefaultFlyout-${type}`);
  }

  /** Chooses a custom profile in the open project default flyout. */
  async selectProjectDefaultCustomProfile(type: BoostProfileType, profileName: string) {
    const flyout = this.projectDefaultFlyout(type);
    await flyout.getByRole('radio', { name: 'Custom boost profile' }).check();
    await flyout.getByTestId('searchBoostProjectDefaultCustomSelect').click();
    await this.page.getByRole('option', { name: profileName, exact: true }).click();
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
    await this.clickRowAction(table, name, /^searchBoostDelete(Rule|Profile)$/);
  }

  /** Clicks a row action, from the row's "All actions" menu when it isn't shown in the row. */
  async clickRowAction(table: Locator, name: string, testId: string | RegExp) {
    const row = this.row(table, name);
    await row.waitFor();
    const inlineAction = row.getByTestId(testId);
    if ((await inlineAction.count()) > 0) {
      await inlineAction.click();
      return;
    }
    await row.getByRole('button', { name: /^All actions/ }).click();
    await this.page.getByRole('dialog').getByTestId(testId).click();
  }

  /** Closes the toasts, which can cover the actions on the right of a row or flyout. */
  async dismissToasts() {
    await this.page.components.toast().closeAll();
  }

  /** The toast with the given title. Its text is also in a live region, so `getByText` finds two. */
  toast(title: string) {
    return this.page.getByTestId('euiToastHeader__title').filter({ hasText: title });
  }

  /** Saves the open rule flyout, once no toast covers its button. */
  async saveRule() {
    await this.dismissToasts();
    await this.ruleFlyout.getByTestId('searchBoostRuleFlyoutSave').click();
  }

  /** Opens the edit flyout of the given rule or profile from its row, or its "All actions" menu. */
  async openEdit(table: Locator, name: string) {
    await this.dismissToasts();
    await this.clickRowAction(table, name, /^searchBoostEdit(Rule|Profile)$/);
  }

  /** How a form field shows: editable, disabled or hidden, as for public, read-only and private. */
  async getFieldAccess(field: Locator): Promise<FieldAccess> {
    if (!(await field.isVisible())) return 'private';
    return (await field.isDisabled()) ? 'read_only' : 'public';
  }

  /** Unchecks a checkbox the user can edit, leaving a read-only or hidden one as it is. */
  async uncheckIfEditable(field: Locator) {
    if ((await this.getFieldAccess(field)) === 'public') {
      await field.uncheck();
    }
  }

  /**
   * Fills in the name and whole-number boost of a new indices profile, in its own flyout or in the
   * rule flyout.
   */
  async fillIndicesProfile({ name, minBoost, maxBoost }: IndicesProfileForm) {
    await this.page.getByTestId('searchBoostProfileFlyoutName').fill(name);
    if (minBoost !== undefined) {
      await this.page
        .getByTestId('searchBoostProfileFlyoutMinBoost-indices')
        .fill(String(minBoost));
    }
    if (maxBoost !== undefined) {
      await this.page
        .getByTestId('searchBoostProfileFlyoutMaxBoost-indices')
        .fill(String(maxBoost));
    }
  }

  /** Fills in a new rule in the open flyout, choosing the profile from the picker. */
  async fillRule({ name, profile, indexPattern }: RuleForm) {
    await this.ruleFlyout.getByTestId('searchBoostRuleFlyoutName').fill(name);
    await this.chooseRuleProfile(profile);
    await this.ruleFlyout.getByTestId('searchBoostRuleFlyoutIndexPattern').fill(indexPattern);
  }

  /** The combo box keeps the chosen profile's name as the value of its input. */
  ruleProfileInput() {
    return this.ruleFlyout
      .getByTestId('searchBoostRuleFlyoutProfile')
      .getByTestId('comboBoxSearchInput');
  }

  async chooseRuleProfile(profile: string) {
    await this.ruleFlyout.getByTestId('searchBoostRuleFlyoutProfile').click();
    await this.page.getByTestId(`searchBoostRuleFlyoutProfileOption-${profile}`).click();
  }

  /** Opens the overflow menu of a details page's header. */
  async openHeaderMenu() {
    await this.page.getByTestId('app-menu-overflow-button').click();
  }

  /** Opens the delete modal from the overflow menu of a details page's header. */
  async openHeaderDelete() {
    await this.openHeaderMenu();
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

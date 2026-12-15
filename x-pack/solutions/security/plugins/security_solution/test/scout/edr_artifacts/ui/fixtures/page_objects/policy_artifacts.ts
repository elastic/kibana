/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Locator, ScoutPage } from '@kbn/scout-security';
import { euiSelectors } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import type {
  ConditionEntryField,
  TrustedDeviceConditionEntryField,
} from '@kbn/securitysolution-utils';
import { TRUSTED_APP_HASH } from '../artifact_tabs_test_data';

export type PolicyArtifactKind =
  | 'trustedApps'
  | 'eventFilters'
  | 'blocklists'
  | 'hostIsolationExceptions'
  | 'trustedDevices'
  | 'endpointExceptions';

const ARTIFACT_FORM_IDENTITY_FIELDS: Record<
  PolicyArtifactKind,
  { name: string; description: string }
> = {
  trustedApps: {
    name: 'trustedApps-form-nameTextField',
    description: 'trustedApps-form-descriptionField',
  },
  eventFilters: {
    name: 'eventFilters-form-name-input',
    description: 'eventFilters-form-description-input',
  },
  blocklists: {
    name: 'blocklist-form-name-input',
    description: 'blocklist-form-description-input',
  },
  hostIsolationExceptions: {
    name: 'hostIsolationExceptions-form-name-input',
    description: 'hostIsolationExceptions-form-description-input',
  },
  trustedDevices: {
    name: 'trustedDevices-form-nameTextField',
    description: 'trustedDevices-form-descriptionField',
  },
  endpointExceptions: {
    name: 'endpointExceptions-form-name-input',
    description: 'endpointExceptions-form-description-input',
  },
};

const TRUSTED_APPS_CONDITION_PREFIX = 'trustedApps-form-conditionsBuilder-group1';

/** Option labels of the trusted devices OS combo box. */
export type TrustedDevicesOsLabel = 'Windows and Mac' | 'Windows' | 'Mac';

/** Option values of the trusted devices operator select. */
export type TrustedDevicesOperator = 'is' | 'match';

export type BlocklistOperator = 'is' | 'is one of' | 'Match';

/** Field option values for which the blocklist form offers the Match (wildcard) operator. */
export type BlocklistMatchField = 'file.path.caseless' | 'file.name';

// Option values are ListOperatorTypeEnum. Label `is` is a prefix of `is one of`,
// so options are selected by value rather than accessible name.
const BLOCKLIST_OPERATOR_VALUE: Record<BlocklistOperator, string> = {
  is: 'match',
  'is one of': 'match_any',
  Match: 'wildcard',
};

export class PolicyArtifactsPage {
  readonly emptyUnexisting: Locator;
  readonly emptyUnassigned: Locator;
  readonly unexistingManageButton: Locator;
  readonly unexistingImportButton: Locator;
  readonly unassignedManageButton: Locator;
  readonly unassignedAssignButton: Locator;
  readonly assignButton: Locator;
  readonly assignFlyout: Locator;
  readonly assignConfirmButton: Locator;
  readonly assignCancelButton: Locator;
  readonly artifactCard: Locator;
  readonly artifactCardTitle: Locator;
  readonly cardActionsButton: Locator;
  readonly viewFullDetailsAction: Locator;
  readonly removeFromPolicyAction: Locator;
  readonly confirmModalConfirmButton: Locator;
  readonly perPolicyRadio: Locator;
  readonly blocklistFieldSelect: Locator;
  readonly blocklistOperatorSelect: Locator;
  readonly blocklistValueInput: Locator;
  readonly blocklistValuesInput: Locator;
  readonly eventFiltersValueInput: Locator;
  readonly eventFiltersValueOptionsList: Locator;
  readonly hostIsolationExceptionsIpInput: Locator;

  constructor(private readonly page: ScoutPage) {
    this.emptyUnexisting = this.page.testSubj.locator('policy-artifacts-empty-unexisting');
    this.emptyUnassigned = this.page.testSubj.locator('policy-artifacts-empty-unassigned');
    this.unexistingManageButton = this.page.testSubj.locator('unexisting-manage-artifacts-button');
    this.unexistingImportButton = this.page.testSubj.locator(
      'unexisting-manage-artifacts-import-button'
    );
    this.unassignedManageButton = this.page.testSubj.locator('unassigned-manage-artifacts-button');
    this.unassignedAssignButton = this.page.testSubj.locator('unassigned-assign-artifacts-button');
    this.assignButton = this.page.testSubj.locator('artifacts-assign-button');
    this.assignFlyout = this.page.testSubj.locator('artifacts-assign-flyout');
    this.assignConfirmButton = this.page.testSubj.locator('artifacts-assign-confirm-button');
    this.assignCancelButton = this.page.testSubj.locator('artifacts-assign-cancel-button');
    this.artifactCard = this.page.testSubj.locator('artifacts-collapsed-list-card');
    this.artifactCardTitle = this.page.testSubj.locator(
      'artifacts-collapsed-list-card-header-titleHolder'
    );
    this.cardActionsButton = this.page.testSubj.locator(
      'artifacts-collapsed-list-card-header-actions-button'
    );
    this.viewFullDetailsAction = this.page.testSubj.locator('view-full-details-action');
    this.removeFromPolicyAction = this.page.testSubj.locator('remove-from-policy-action');
    this.confirmModalConfirmButton = this.page.testSubj.locator('confirmModalConfirmButton');
    // Forms prefix this id (`*-form-effectedPolicies-perPolicy`).
    this.perPolicyRadio = this.page.getByTestId(/-perPolicy$/);
    this.blocklistFieldSelect = this.page.testSubj.locator('blocklist-form-field-select');
    this.blocklistOperatorSelect = this.page.testSubj.locator(
      'blocklist-form-operator-select-multi'
    );
    this.blocklistValueInput = this.page.testSubj.locator('blocklist-form-value-input');
    this.blocklistValuesInput = this.page.testSubj.locator('blocklist-form-values-input');
    this.eventFiltersValueInput = this.page.testSubj
      .locator('valuesAutocompleteMatch')
      .getByRole('combobox');
    // EUI renders the options list in a portal, outside the combo box.
    this.eventFiltersValueOptionsList = this.page.locator(
      euiSelectors.comboBox.optionsListFor('valuesAutocompleteMatch')
    );
    this.hostIsolationExceptionsIpInput = this.page.testSubj.locator(
      'hostIsolationExceptions-form-ip-input'
    );
  }

  eventFiltersValueOptions(): Locator {
    return this.eventFiltersValueOptionsList.getByRole('option');
  }

  /** EUI shows this hint only once the list has loaded and no option matches `value`. */
  eventFiltersValueNoMatchHint(value: string): Locator {
    return this.eventFiltersValueOptionsList.getByText(`Add ${value} as a custom option`);
  }

  criteria(selector: string): Locator {
    return this.page.testSubj.locator(selector);
  }

  artifactCheckbox(artifactName: string): Locator {
    return this.page.testSubj.locator(`${artifactName}_checkbox`);
  }

  async waitForEmptyUnexisting() {
    await this.emptyUnexisting.waitFor({ state: 'visible' });
  }

  async waitForEmptyUnassigned() {
    await this.emptyUnassigned.waitFor({ state: 'visible' });
  }

  async waitForAssignedList() {
    await this.artifactCard.waitFor({ state: 'visible' });
  }

  async openCreateFromEmptyTab() {
    await this.unexistingManageButton.click();
  }

  async openManageFromUnassigned() {
    await this.unassignedManageButton.click();
  }

  async openAssignFromUnassigned() {
    await this.unassignedAssignButton.click();
    await this.assignFlyout.waitFor({ state: 'visible' });
  }

  async openAssignFlyout() {
    await this.assignButton.click();
    await this.assignFlyout.waitFor({ state: 'visible' });
  }

  async cancelAssignFlyout() {
    await this.assignCancelButton.click();
  }

  async assignArtifact(artifactName: string) {
    await this.artifactCheckbox(artifactName).click();
    await this.assignConfirmButton.click();
  }

  async openCardActions() {
    await this.cardActionsButton.click();
  }

  async removeAssignedArtifactFromPolicy() {
    await this.openCardActions();
    await this.removeFromPolicyAction.click();
    await this.confirmModalConfirmButton.click();
  }

  async selectPerPolicyAssignment() {
    await this.perPolicyRadio.click();
  }

  async submitCreateForm(pagePrefix: string) {
    await this.page.testSubj.locator(`${pagePrefix}-flyout-submitButton`).click();
  }

  async fillNameAndDescription(kind: PolicyArtifactKind, name: string, description: string) {
    const fields = ARTIFACT_FORM_IDENTITY_FIELDS[kind];
    await this.page.testSubj.locator(fields.name).fill(name);
    await this.page.testSubj.locator(fields.description).fill(description);
  }

  /**
   * Fills the create form with the type's default condition. `name` overrides
   * the default title for suites that need a unique item per test.
   */
  async fillCreateForm(kind: PolicyArtifactKind, name?: string) {
    switch (kind) {
      case 'trustedApps':
        await this.fillTrustedAppsForm(name);
        return;
      case 'eventFilters':
        await this.fillEventFiltersForm(name);
        return;
      case 'blocklists':
        await this.fillBlocklistForm(name);
        return;
      case 'hostIsolationExceptions':
        await this.fillHostIsolationExceptionsForm(name);
        return;
      case 'trustedDevices':
        await this.fillTrustedDevicesForm(name);
        return;
      case 'endpointExceptions':
        await this.fillEndpointExceptionsForm(name);
    }
  }

  private async fillComboBox(testSubj: string, value: string, custom = false, scope?: Locator) {
    const combo = this.page.components.comboBox(testSubj, scope);
    if (custom) {
      await combo.setCustomSelectedOptions([value]);
      return;
    }
    // Field autocomplete is backed by ES field caps and can lag after first
    // document ingest; the EUI helper default (2.5s) is too short.
    await combo.setSelectedOptions([value], { timeout: 10_000 });
  }

  private async fillTrustedAppsForm(name = 'Trusted application name') {
    await this.fillNameAndDescription(
      'trustedApps',
      name,
      'This is the trusted application description'
    );
    await this.page.testSubj
      .locator('trustedApps-form-conditionsBuilder-group1-entry0-field')
      .click();
    await this.page.testSubj
      .locator('trustedApps-form-conditionsBuilder-group1-entry0-field-type-Hash')
      .click();
    await this.page.testSubj
      .locator('trustedApps-form-conditionsBuilder-group1-entry0-value')
      .fill(TRUSTED_APP_HASH.toUpperCase());
  }

  async selectTrustedAppsOs(os: string) {
    await this.page.components
      .superSelect('trustedApps-form-osSelectField')
      .selectOptionByValue(os);
  }

  /**
   * Selects the field of one condition entry of the first group. The
   * Signature option of an OS is only offered once that OS is selected.
   */
  async selectTrustedAppsConditionField(entry: number, field: ConditionEntryField) {
    await this.page.components
      .superSelect(`${TRUSTED_APPS_CONDITION_PREFIX}-entry${entry}-field`)
      .selectOptionByValue(field);
  }

  trustedAppsConditionValueInput(entry: number): Locator {
    return this.page.testSubj.locator(`${TRUSTED_APPS_CONDITION_PREFIX}-entry${entry}-value`);
  }

  /** Types at the end of a condition value with real key presses, keeping what it holds. */
  async typeInTrustedAppsConditionValue(entry: number, text: string) {
    const input = this.trustedAppsConditionValueInput(entry);
    await input.focus();
    // `End` does not move the caret of a text input on macOS, so place it explicitly.
    await input.evaluate((element: HTMLInputElement) => {
      element.setSelectionRange(element.value.length, element.value.length);
    });
    await input.pressSequentially(text);
  }

  async replaceTrustedAppsConditionValue(entry: number, text: string) {
    const input = this.trustedAppsConditionValueInput(entry);
    await input.clear();
    await input.pressSequentially(text);
  }

  async addTrustedAppsAndCondition() {
    await this.page.testSubj.locator(`${TRUSTED_APPS_CONDITION_PREFIX}-AndButton`).click();
  }

  async removeTrustedAppsCondition(entry: number) {
    await this.page.testSubj
      .locator(`${TRUSTED_APPS_CONDITION_PREFIX}-entry${entry}-remove`)
      .click();
  }

  private async fillEventFiltersForm(name = 'Event filter name') {
    await this.fillNameAndDescription('eventFilters', name, 'This is the event filter description');
    await this.fillComboBox('fieldAutocompleteComboBox', '@timestamp');
    await this.fillComboBox('valuesAutocompleteMatch', '1234', true);
    await this.page.testSubj.locator('eventFilters-form-description-input').click();
  }

  /**
   * Swaps the field of the single event filters condition in the open
   * flyout; the builder clears the old value when the field changes.
   */
  async replaceEventFiltersCondition(field: string, value: string) {
    // The form shows a loader until the field list loads. Driving the combo
    // before it renders makes the helper clear the field first, and the
    // builder then re-fills the edited item's original field.
    await this.page.testSubj.locator('fieldAutocompleteComboBox').waitFor({ state: 'visible' });
    await this.fillComboBox('fieldAutocompleteComboBox', field);
    await this.fillComboBox('valuesAutocompleteMatch', value, true);
    await this.page.testSubj.locator('eventFilters-form-description-input').click();
  }

  /**
   * Types at the end of the event filters condition value with real key
   * presses. The combo box shows the selected value as plain text, so the
   * typed text appends to it; the EUI helper clears the input first.
   */
  async typeInEventFiltersValue(text: string) {
    await this.openEventFiltersValueList();
    await this.eventFiltersValueInput.press('End');
    await this.eventFiltersValueInput.pressSequentially(text);
  }

  /**
   * Focusing the combo box opens its list and re-focuses the input on the
   * next frame, which moves the caret; keys sent before that land elsewhere.
   */
  private async openEventFiltersValueList() {
    await this.eventFiltersValueInput.click();
    await this.eventFiltersValueOptionsList.waitFor({ state: 'visible' });
  }

  async pressInEventFiltersValue(key: string) {
    await this.eventFiltersValueInput.press(key);
  }

  /**
   * Empties the event filters condition value with select-all and Backspace,
   * as a user does: the builder renders this combo box without a clear button.
   */
  async clearEventFiltersValue() {
    await this.eventFiltersValueInput.press('ControlOrMeta+A');
    await this.eventFiltersValueInput.press('Backspace');
  }

  private async fillBlocklistForm(name = 'Blocklist name') {
    await this.fillNameAndDescription('blocklists', name, 'This is the blocklist description');
    await this.blocklistFieldSelect.click();
    await this.page.testSubj.locator('blocklist-form-file.hash.*').click();
    await this.fillComboBox('blocklist-form-values-input', TRUSTED_APP_HASH.toUpperCase(), true);
    await this.page.testSubj.locator('blocklist-form-name-input').click();
  }

  /**
   * Windows signature is the only blocklist field whose operator can be
   * `is` (single value) or `is one of` (combo). Hash/path keep a read-only
   * "is one of".
   */
  async fillBlocklistSignatureCreateForm({
    name,
    description,
    operator,
    value,
  }: {
    name: string;
    description: string;
    operator: BlocklistOperator;
    value: string | string[];
  }) {
    await this.fillNameAndDescription('blocklists', name, description);
    await this.selectBlocklistField('file.Ext.code_signature');
    await this.selectBlocklistOperator(operator);
    await this.fillBlocklistSignatureValue(operator, value);
  }

  /**
   * Path and File Name accept the Match (wildcard) operator with a single
   * value. On Windows the File Name option value is `file.name`; the form
   * stores it as `file.name.caseless` once Match is selected.
   */
  async fillBlocklistMatchCreateForm({
    name,
    description,
    field,
    value,
  }: {
    name: string;
    description: string;
    field: BlocklistMatchField;
    value: string;
  }) {
    await this.fillNameAndDescription('blocklists', name, description);
    await this.selectBlocklistField(field);
    await this.selectBlocklistOperator('Match');
    await this.blocklistValueInput.fill(value);
  }

  private async selectBlocklistField(value: string) {
    // SuperSelect's listbox is page-global and `open()` no-ops if any listbox
    // is still visible. Selecting via the helper waits for this dropdown to
    // detach so the operator SuperSelect can open afterward.
    await this.page.components
      .superSelect('blocklist-form-field-select')
      .selectOptionByValue(value);
    await this.blocklistOperatorSelect.waitFor({ state: 'visible' });
  }

  async selectBlocklistOperator(operator: BlocklistOperator) {
    await this.blocklistOperatorSelect.waitFor({ state: 'visible' });
    await this.page.components
      .superSelect('blocklist-form-operator-select-multi')
      .selectOptionByValue(BLOCKLIST_OPERATOR_VALUE[operator]);

    if (operator !== 'is one of') {
      await this.blocklistValueInput.waitFor({ state: 'visible' });
      return;
    }
    await this.blocklistValuesInput.waitFor({ state: 'visible' });
  }

  private async fillBlocklistSignatureValue(operator: BlocklistOperator, value: string | string[]) {
    if (operator === 'is') {
      const singleValue = Array.isArray(value) ? value.join(',') : value;
      await this.blocklistValueInput.fill(singleValue);
      return;
    }

    const values = Array.isArray(value) ? value : [value];
    await this.page.components
      .comboBox('blocklist-form-values-input')
      .setCustomSelectedOptions(values);
    await this.page.testSubj.locator('blocklist-form-name-input').click();
  }

  private async fillHostIsolationExceptionsForm(name = 'Host Isolation exception name') {
    await this.fillNameAndDescription(
      'hostIsolationExceptions',
      name,
      'This is the host isolation exception description'
    );
    await this.hostIsolationExceptionsIpInput.fill('1.1.1.1');
  }

  /** Replaces the IP of the host isolation exception in the open flyout. */
  async replaceHostIsolationExceptionsIp(ip: string) {
    await this.hostIsolationExceptionsIpInput.fill(ip);
  }

  private async fillTrustedDevicesForm(name = 'Trusted device name') {
    await this.fillNameAndDescription(
      'trustedDevices',
      name,
      'This is the trusted device description'
    );
    // OS is an EuiComboBox; field is an EuiSuperSelect. Both render options in
    // a body portal, so page-wide `getByRole('option')` can hit the wrong list.
    await this.fillComboBox('trustedDevices-form-osSelectField', 'Windows and Mac');
    await this.page.components
      .superSelect('trustedDevices-form-entry0fieldSelect')
      .selectOptionByLabel('Host');
    await this.fillComboBox('trustedDevices-form-entry0valueField', 'test-host', true);
  }

  /**
   * Selects the OS by its exact label (`Windows` is a prefix of `Windows and
   * Mac`). Selecting the option that is already selected changes nothing.
   */
  async selectTrustedDevicesOs(os: TrustedDevicesOsLabel) {
    await this.fillComboBox('trustedDevices-form-osSelectField', os);
  }

  /** The Username field is only offered once a Windows-only OS is selected. */
  async selectTrustedDevicesConditionField(entry: number, field: TrustedDeviceConditionEntryField) {
    await this.page.components
      .superSelect(`trustedDevices-form-entry${entry}fieldSelect`)
      .selectOptionByValue(field);
  }

  async selectTrustedDevicesOperator(entry: number, operator: TrustedDevicesOperator) {
    await this.page.components
      .superSelect(`trustedDevices-form-entry${entry}operatorSelect`)
      .selectOptionByValue(operator);
  }

  trustedDevicesConditionValueInput(entry: number): Locator {
    return this.page.testSubj
      .locator(`trustedDevices-form-entry${entry}valueField`)
      .getByRole('combobox');
  }

  /** Types a value with real key presses and commits it as a custom option with Enter. */
  async typeTrustedDevicesConditionValue(entry: number, value: string) {
    const input = this.trustedDevicesConditionValueInput(entry);
    await input.click();
    await input.pressSequentially(value);
    await input.press('Enter');
  }

  /**
   * Empties the value with select-all and Backspace, as a user does: the
   * combo box renders without a clear button.
   */
  async clearTrustedDevicesConditionValue(entry: number) {
    const input = this.trustedDevicesConditionValueInput(entry);
    await input.press('ControlOrMeta+A');
    await input.press('Backspace');
  }

  private async fillEndpointExceptionsForm(name = 'Endpoint exception name') {
    await this.fillNameAndDescription(
      'endpointExceptions',
      name,
      'This is the endpoint exception description'
    );
    await this.fillComboBox('fieldAutocompleteComboBox', 'agent.version');
    await this.fillComboBox('valuesAutocompleteMatch', '1234', true);
    await this.commitEndpointExceptionEntry();
  }

  /**
   * Adds one OR group and fills its field and value. The field combobox stores
   * the selection on the input value, so the new group is the entry whose
   * field input is still empty.
   */
  async addEndpointExceptionOrCondition(field: string, value: string) {
    await this.page.testSubj.locator('exceptionsOrButton').click();
    const entry = await this.emptyEndpointExceptionEntry();
    await this.fillComboBox('fieldAutocompleteComboBox', field, false, entry);
    await this.fillComboBox('valuesAutocompleteMatch', value, true, entry);
    await this.commitEndpointExceptionEntry();
  }

  async addEndpointExceptionOrConditions(
    conditions: ReadonlyArray<{ field: string; value: string }>
  ) {
    for (const condition of conditions) {
      await this.addEndpointExceptionOrCondition(condition.field, condition.value);
    }
  }

  private async emptyEndpointExceptionEntry(): Promise<Locator> {
    const flyout = this.page.testSubj.locator('endpointExceptionsListPage-flyout');
    const entries = flyout.getByTestId('exceptionEntriesContainer');
    let emptyIndex = -1;

    await expect(async () => {
      const emptyIndexes = await entries.evaluateAll((nodes) =>
        nodes.flatMap((node, index) => {
          const input = node.querySelector('[data-test-subj="fieldAutocompleteComboBox"] input');
          return input instanceof HTMLInputElement && input.value === '' ? [index] : [];
        })
      );
      expect(emptyIndexes).toHaveLength(1);
      emptyIndex = emptyIndexes[0];
    }).toPass();

    return flyout.locator(`[data-test-subj="exceptionEntriesContainer"] >> nth=${emptyIndex}`);
  }

  private async commitEndpointExceptionEntry() {
    await this.page.testSubj.locator('endpointExceptions-form-description-input').click();
  }
}

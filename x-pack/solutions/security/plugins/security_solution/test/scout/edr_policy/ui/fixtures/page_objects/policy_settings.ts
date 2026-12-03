/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { APP_LOAD_TIMEOUT_MS } from '@kbn/scout-security';
import type { Locator, ScoutPage } from '@kbn/scout-security';
import type { ProtectionModes } from '../../../../../../common/endpoint/types';

export type PolicyOs = 'windows' | 'mac' | 'linux';

/** Save sends PUT /api/fleet/package_policies/{id}, in the worker's space. */
const PACKAGE_POLICY_UPDATE_PATH = /\/api\/fleet\/package_policies\/[^/]+$/;

/**
 * Fleet can be slow while it sets up a new space. Shorter than the test timeout (60 s local, 90 s
 * on Cloud), so this wait fails first and its message, with the status and body, is reported.
 */
const SAVE_TIMEOUT_MS = 30_000;

/** Settings tab of the endpoint policy details page. Actions and locators only. */
export class PolicySettingsPage {
  readonly saveButton: Locator;
  readonly malwareProtectionSwitch: Locator;
  readonly memoryProtectionSwitch: Locator;
  readonly protectionUpdatesTab: Locator;
  readonly confirmModal: Locator;
  readonly confirmModalConfirmButton: Locator;
  readonly successToast: Locator;

  constructor(private readonly page: ScoutPage) {
    this.saveButton = this.page.testSubj.locator('policyDetailsSaveButton');
    this.malwareProtectionSwitch = this.page.testSubj.locator(
      'endpointPolicyForm-malware-enableDisableSwitch'
    );
    this.memoryProtectionSwitch = this.page.testSubj.locator(
      'endpointPolicyForm-memory-enableDisableSwitch'
    );
    this.protectionUpdatesTab = this.page.testSubj.locator('policyProtectionUpdatesTab');
    this.confirmModal = this.page.testSubj.locator('policyDetailsConfirmModal');
    this.confirmModalConfirmButton = this.confirmModal.getByTestId('confirmModalConfirmButton');
    this.successToast = this.page.testSubj.locator('policyDetailsSuccessMessage');
  }

  /** Opens the tab of `policyId` and waits until the policy form has rendered. */
  async goto(policyId: string): Promise<void> {
    await this.page.gotoApp(`security/administration/policy/${policyId}/settings`, {
      readyWhen: this.malwareProtectionSwitch,
      // A cold Security app load after a custom-role login can exceed the 30s default.
      readyTimeout: APP_LOAD_TIMEOUT_MS,
    });
  }

  malwareModeSelect(os: PolicyOs): Locator {
    return this.page.testSubj.locator(`endpointPolicyForm-malware-${os}-mode`);
  }

  customYaraSignaturesSwitch(os: PolicyOs): Locator {
    return this.page.testSubj.locator(
      `endpointPolicyForm-memory-${os}-customYaraSignatures-enableDisableSwitch`
    );
  }

  async selectMalwareMode(os: PolicyOs, mode: ProtectionModes): Promise<void> {
    await this.page.components
      .superSelect(`endpointPolicyForm-malware-${os}-mode`)
      .selectOptionByValue(mode);
  }

  async toggleMalwareProtection(): Promise<void> {
    await this.malwareProtectionSwitch.click();
  }

  async toggleMemoryProtection(): Promise<void> {
    await this.memoryProtectionSwitch.click();
  }

  async toggleCustomYaraSignatures(os: PolicyOs): Promise<void> {
    await this.customYaraSignaturesSwitch(os).click();
  }

  /** Saves the form through the confirm modal and waits for the success toast, then closes it. */
  async save(): Promise<void> {
    await this.saveButton.click();
    // Register the wait before Confirm so a fast response cannot be missed.
    const saveResponse = this.page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        PACKAGE_POLICY_UPDATE_PATH.test(new URL(response.url()).pathname),
      { timeout: SAVE_TIMEOUT_MS }
    );
    // If Confirm fails first, the unawaited wait would reject later as an unhandled rejection.
    saveResponse.catch(() => undefined);
    await this.confirmModalConfirmButton.click();
    const response = await saveResponse;
    if (response.status() !== 200) {
      throw new Error(
        `Saving the policy returned status ${response.status()}: ${await response.text()}`
      );
    }
    await this.successToast.waitFor({ state: 'visible' });
    // The toast can cover the form; close it so later actions and reads are not blocked.
    await this.successToast.getByTestId('toastCloseButton').click();
    await this.successToast.waitFor({ state: 'hidden' });
  }

  async openProtectionUpdatesTab(): Promise<void> {
    await this.protectionUpdatesTab.click();
  }
}

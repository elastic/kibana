/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { APP_LOAD_TIMEOUT_MS, spaceTest } from '@kbn/scout-security';
import type { Locator, ScoutPage } from '@kbn/scout-security';
import type { ProtectionModes } from '../../../../../../common/endpoint/types';

export type PolicyOs = 'windows' | 'mac' | 'linux';

export type PolicyProtection = 'malware' | 'ransomware' | 'memory' | 'behaviour';

/** Save sends PUT /api/fleet/package_policies/{id}, in the worker's space. */
const PACKAGE_POLICY_UPDATE_PATH = /\/api\/fleet\/package_policies\/[^/]+$/;

/**
 * Fleet can be slow while it sets up a new space. Shorter than the test timeout (60 s local, 90 s
 * on Cloud), so this wait fails first and its message, with the status and body, is reported.
 */
const SAVE_TIMEOUT_MS = 30_000;

type SaveResponse = Awaited<ReturnType<ScoutPage['waitForResponse']>>;

/** Settings tab of the endpoint policy details page. Actions and locators only. */
export class PolicySettingsPage {
  readonly saveButton: Locator;
  readonly malwareProtectionSwitch: Locator;
  readonly memoryProtectionSwitch: Locator;
  readonly protectionUpdatesTab: Locator;
  readonly confirmModal: Locator;
  readonly confirmModalConfirmButton: Locator;
  readonly successToast: Locator;
  /** The header back link; it returns to the page the policy was opened from. */
  readonly backLink: Locator;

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
    this.backLink = this.page.testSubj.locator('appHeaderBack');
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

  /** The enable switch of the card of `protection`, such as `malware` or `ransomware`. */
  protectionSwitch(protection: PolicyProtection): Locator {
    return this.page.testSubj.locator(`endpointPolicyForm-${protection}-enableDisableSwitch`);
  }

  private windowsSettings(protection: PolicyProtection): Locator {
    return this.page.testSubj.locator(`endpointPolicyForm-${protection}-windows`);
  }

  /** The upsell shown in the Windows settings of `protection` where custom notification is locked. */
  customNotificationLockedCard(protection: PolicyProtection): Locator {
    return this.windowsSettings(protection).getByTestId(
      'endpointPolicy-customNotificationLockedCard'
    );
  }

  customNotificationLockedCardBadge(protection: PolicyProtection): Locator {
    return this.windowsSettings(protection).getByTestId(
      'endpointPolicy-customNotificationLockedCard-badge'
    );
  }

  customNotificationLockedCardTitle(protection: PolicyProtection): Locator {
    return this.windowsSettings(protection).getByTestId(
      'endpointPolicy-customNotificationLockedCard-title'
    );
  }

  /** The custom notification message input in the Windows settings of `protection`. */
  customNotificationMessage(protection: PolicyProtection): Locator {
    return this.windowsSettings(protection).getByTestId(
      `endpointPolicyForm-${protection}-windows-notifyUser-customMessage`
    );
  }

  customYaraSignaturesSwitch(os: PolicyOs): Locator {
    return this.page.testSubj.locator(
      `endpointPolicyForm-memory-${os}-customYaraSignatures-enableDisableSwitch`
    );
  }

  blocklistSwitch(os: PolicyOs): Locator {
    return this.page.testSubj.locator(
      `endpointPolicyForm-malware-${os}-blocklist-enableDisableSwitch`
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

  /** Clicks Save, then Confirm, and returns the response to the policy update. */
  private async submitSave(): Promise<SaveResponse> {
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
    return saveResponse;
  }

  /** The status and body of a rejected save, and the policy as it is now. */
  private async describeFailedSave(response: SaveResponse): Promise<string> {
    // A 409 means the policy was rewritten after this page read it: report its current version.
    const current = await this.page.request
      .get(response.url(), { headers: { 'Elastic-Api-Version': '2023-10-31' } })
      .then(async (read) => {
        const { item } = await read.json();
        return [
          `revision ${item.revision}`,
          `updated_at ${item.updated_at}`,
          `updated_by ${item.updated_by}`,
        ].join(', ');
      })
      .catch((error: Error) => `unreadable (${error.message})`);
    return (
      `Saving the policy returned status ${response.status()}: ${await response.text()}. ` +
      `Policy now: ${current}`
    );
  }

  /**
   * Fails with the status, body and policy readback unless the save returned 200, then closes the
   * success toast.
   */
  private async finishSave(response: SaveResponse): Promise<void> {
    if (response.status() !== 200) {
      throw new Error(await this.describeFailedSave(response));
    }
    await this.successToast.waitFor({ state: 'visible' });
    // The toast can cover the form; close it so later actions and reads are not blocked.
    await this.successToast.getByTestId('toastCloseButton').click();
    await this.successToast.waitFor({ state: 'hidden' });
  }

  /** Saves the form through the confirm modal and waits for the success toast, then closes it. */
  async save(): Promise<void> {
    await this.finishSave(await this.submitSave());
  }

  /**
   * Saves like `save()`. On a 409 only (something rewrote the policy after this page read it), it
   * records the conflict, reloads the page so it reads the current policy, redoes the edit with
   * `redoEdit` and saves once more. Any other status, or a second failure, fails the test.
   */
  async saveAndRedoOnConflict(policyId: string, redoEdit: () => Promise<void>): Promise<void> {
    const response = await this.submitSave();
    if (response.status() === 409) {
      // Keep the evidence even when the second save passes.
      spaceTest.info().annotations.push({
        type: 'policy-save-conflict',
        description: await this.describeFailedSave(response),
      });
      await this.goto(policyId);
      await redoEdit();
      await this.save();
      return;
    }
    await this.finishSave(response);
  }

  async openProtectionUpdatesTab(): Promise<void> {
    await this.protectionUpdatesTab.click();
  }
}

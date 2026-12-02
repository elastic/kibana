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

/** Settings tab of the endpoint policy details page. Actions and locators only. */
export class PolicySettingsPage {
  readonly saveButton: Locator;
  readonly malwareProtectionSwitch: Locator;
  readonly memoryProtectionSwitch: Locator;
  readonly protectionUpdatesTab: Locator;
  readonly confirmModal: Locator;
  readonly confirmModalConfirmButton: Locator;
  readonly successToast: Locator;

  /** DIAGNOSTIC for #308953: recent Fleet/endpoint/internal requests seen by this page. */
  private readonly networkLog: string[] = [];

  constructor(private readonly page: ScoutPage) {
    this.page.on('response', async (response) => {
      const url = response.url();
      if (!/\/(api\/fleet|api\/endpoint|internal\/)/.test(url)) return;
      const request = response.request();
      const status = response.status();
      let line = `${new Date().toISOString()} ${request.method()} ${url} -> ${status}`;
      if (status >= 400 || request.method() !== 'GET') {
        const body = await response.text().catch(() => '<unreadable>');
        line += ` body=${body.slice(0, 1500)}`;
      }
      this.networkLog.push(line);
      if (this.networkLog.length > 60) this.networkLog.shift();
    });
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
    await this.confirmModalConfirmButton.click();
    try {
      await this.successToast.waitFor({ state: 'visible' });
    } catch (error) {
      const toasts = await this.page.testSubj
        .locator('globalToastList')
        .innerText()
        .catch(() => 'n/a');
      throw new Error(
        `[diag #308953] no success toast after save. Toasts: ${toasts}\nLast requests:\n${this.networkLog
          .slice(-40)
          .join('\n')}\n${(error as Error).message}`
      );
    }
    // The toast can cover the form; close it so later actions and reads are not blocked.
    await this.successToast.getByTestId('toastCloseButton').click();
    await this.successToast.waitFor({ state: 'hidden' });
  }

  async openProtectionUpdatesTab(): Promise<void> {
    await this.protectionUpdatesTab.click();
  }
}

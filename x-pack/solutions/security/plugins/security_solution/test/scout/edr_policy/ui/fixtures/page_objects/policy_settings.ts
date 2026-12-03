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

  /** DIAGNOSTIC for #308953: requests in flight and recently completed on this page. */
  private readonly pendingRequests = new Map<
    unknown,
    { at: string; startedMs: number; line: string }
  >();

  private readonly completedRequests: string[] = [];

  private readonly clicks: string[] = [];

  constructor(private readonly page: ScoutPage) {
    const isRelevant = (method: string, url: string) =>
      method !== 'GET' || /\/(api\/fleet|api\/endpoint|internal\/)/.test(url);
    const complete = (line: string) => {
      this.completedRequests.push(line);
      if (this.completedRequests.length > 100) this.completedRequests.shift();
    };

    this.page.on('request', (request) => {
      const method = request.method();
      const url = request.url();
      if (!isRelevant(method, url)) return;
      this.pendingRequests.set(request, {
        at: new Date().toISOString(),
        startedMs: Date.now(),
        line: `${method} ${url}`,
      });
    });
    this.page.on('response', async (response) => {
      const request = response.request();
      const entry = this.pendingRequests.get(request);
      if (!entry) return;
      const status = response.status();
      let line = `${entry.at} ${entry.line} -> ${status} (${Date.now() - entry.startedMs}ms)`;
      if (request.method() !== 'GET' || status >= 400) {
        const body = await response.text().catch(() => '<unreadable>');
        line += ` body=${body.slice(0, 1500)}`;
      }
      this.pendingRequests.delete(request);
      complete(line);
    });
    this.page.on('requestfailed', (request) => {
      const entry = this.pendingRequests.get(request);
      if (!entry) return;
      this.pendingRequests.delete(request);
      complete(
        `${entry.at} ${entry.line} -> FAILED ${request.failure()?.errorText ?? ''} (${
          Date.now() - entry.startedMs
        }ms)`
      );
    });
    this.page.on('requestfinished', (request) => {
      // The response handler records the line; this only clears a request whose response event was missed.
      this.pendingRequests.delete(request);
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
    this.clicks.push(`${new Date().toISOString()} click save`);
    await this.saveButton.click();
    this.clicks.push(`${new Date().toISOString()} click confirm`);
    await this.confirmModalConfirmButton.click();
    try {
      await this.successToast.waitFor({ state: 'visible' });
    } catch (error) {
      const now = Date.now();
      const toasts = await this.page.testSubj
        .locator('globalToastList')
        .innerText()
        .catch(() => 'n/a');
      const unreturned = [...this.pendingRequests.values()].map(
        (entry) => `${entry.at} ${entry.line} unreturned for ${now - entry.startedMs}ms`
      );
      throw new Error(
        [
          `[diag #308953] no success toast after save at ${new Date(now).toISOString()}.`,
          `Toasts: ${toasts}`,
          `Clicks: ${this.clicks.join(' | ')}`,
          `Unreturned requests (${unreturned.length}):`,
          ...unreturned,
          'Last 40 completed requests:',
          ...this.completedRequests.slice(-40),
          (error as Error).message,
        ].join('\n')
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

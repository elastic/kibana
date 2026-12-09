/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Locator, ScoutPage } from '@kbn/scout-security';

/** Fleet "Assign new policy" modal, opened on the agent details page. Actions and locators only. */
export class FleetAgentReassignModal {
  readonly modal: Locator;
  readonly confirmButton: Locator;
  private readonly policyClearButton: Locator;
  private readonly policySearchInput: Locator;

  constructor(private readonly page: ScoutPage) {
    this.modal = this.page.testSubj.locator('agentReassignPolicyModal');
    this.confirmButton = this.modal.getByTestId('confirmModalConfirmButton');
    // Fleet sets no data-test-subj on the agent policy combo box, so `page.components.comboBox`
    // cannot target it; these are the inner EuiComboBox subjects, scoped to the modal.
    this.policyClearButton = this.modal.getByTestId('comboBoxClearButton');
    this.policySearchInput = this.modal.getByTestId('comboBoxSearchInput');
  }

  /** Replaces the selected agent policy with the one named `policyName`. */
  async selectAgentPolicy(policyName: string): Promise<void> {
    await this.policyClearButton.click();
    await this.policySearchInput.fill(policyName);
    // The options list renders in a portal, outside the modal.
    await this.page.getByRole('option', { name: policyName, exact: true }).click();
  }

  /** Confirms the reassignment and waits for the modal to close. */
  async confirm(): Promise<void> {
    await this.confirmButton.click();
    await this.modal.waitFor({ state: 'hidden' });
  }
}

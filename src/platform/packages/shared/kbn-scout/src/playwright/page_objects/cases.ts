/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Locator } from '@playwright/test';
import type { ScoutPage } from '..';

export interface CasesComponentOptions {
  /** Budget for the toast, case view and attachments waits; the action timeout when unset. */
  timeout?: number;
}

/**
 * Page object for the Cases plugin UI: the embedded parts any "Add to case" action opens (the case
 * selector modal, the create-case form and the case-created toast) and the Cases app case view
 * they lead to. It knows no solution: navigation to a case and attachment-specific locators
 * (accordions, rows) belong to the solution's wrapper.
 *
 * @example
 * const cases = new CasesComponent(page, { timeout: 30_000 });
 * await cases.openCreateCaseForm();
 * await cases.fillCreateCaseForm('title', 'description');
 * await cases.submitCreateCaseForm();
 * await cases.openCaseFromToast();
 */
export class CasesComponent {
  readonly selectCaseModal: Locator;
  readonly createNewCaseFromModalButton: Locator;
  readonly createCaseNameInput: Locator;
  readonly createCaseDescriptionInput: Locator;
  readonly createCaseSubmitButton: Locator;
  readonly caseToastLink: Locator;
  readonly caseViewTabs: Locator;
  readonly attachmentsTab: Locator;
  readonly attachmentsContainer: Locator;

  private readonly timeout: number | undefined;

  constructor(
    protected readonly page: ScoutPage,
    { timeout }: CasesComponentOptions = {}
  ) {
    this.timeout = timeout;
    this.selectCaseModal = page.testSubj.locator('all-cases-modal');
    this.createNewCaseFromModalButton = this.selectCaseModal.getByTestId(
      'cases-table-add-case-filter-bar'
    );
    this.createCaseNameInput = page.testSubj.locator('caseTitle').getByRole('textbox');
    this.createCaseDescriptionInput = page.testSubj.locator('caseDescription').getByRole('textbox');
    this.createCaseSubmitButton = page.testSubj.locator('create-case-submit');
    this.caseToastLink = page.testSubj.locator('toaster-content-case-view-link');
    this.caseViewTabs = page.testSubj.locator('case-view-tabs');
    this.attachmentsTab = page.testSubj.locator('case-view-tab-title-attachments');
    this.attachmentsContainer = page.testSubj.locator('case-view-attachments');
  }

  selectCaseButton(caseId: string): Locator {
    return this.selectCaseModal.getByTestId(`cases-table-row-select-${caseId}`);
  }

  /** The Activity comments of one attachment type, given as a registered attachment type id. */
  activityComments(attachmentType: string): Locator {
    return this.page.testSubj.locator(`comment-${attachmentType}-${attachmentType}`);
  }

  async selectCase(caseId: string): Promise<void> {
    await this.selectCaseButton(caseId).click();
  }

  async openCreateCaseForm(): Promise<void> {
    await this.createNewCaseFromModalButton.click();
  }

  async fillCreateCaseForm(title: string, description: string): Promise<void> {
    await this.createCaseNameInput.fill(title);
    await this.createCaseDescriptionInput.fill(description);
  }

  async submitCreateCaseForm(): Promise<void> {
    await this.createCaseSubmitButton.click();
  }

  /** Follows the "View case" link of the case success toast and waits for the case view. */
  async openCaseFromToast(): Promise<void> {
    // The toast shows only after the case create and attachment requests resolve.
    await this.caseToastLink.waitFor({ state: 'visible', timeout: this.timeout });
    await this.caseToastLink.click();
    await this.waitForCaseView();
  }

  /** `case-view-tabs` renders only once the case fetch resolves. */
  async waitForCaseView(): Promise<void> {
    await this.caseViewTabs.waitFor({ state: 'visible', timeout: this.timeout });
  }

  /** The id of the open case, read from the case view URL. */
  async getOpenCaseId(): Promise<string> {
    await this.waitForCaseView();
    const url = this.page.url();
    const caseId = /\/cases\/([^/?#]+)/.exec(url)?.[1];
    if (caseId == null) {
      throw new Error(`Not on a case view, so no case id to read: ${url}`);
    }
    return caseId;
  }

  /** The case view opens on Activity; attachment sections live in the Attachments tab. */
  async openAttachmentsTab(): Promise<void> {
    await this.attachmentsTab.waitFor({ state: 'visible', timeout: this.timeout });
    await this.attachmentsTab.click();
    await this.attachmentsContainer.waitFor({ state: 'visible', timeout: this.timeout });
  }
}

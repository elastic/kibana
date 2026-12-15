/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Locator, ScoutPage } from '@kbn/scout';
import { DATA_LOAD_TIMEOUT_MS } from '../../../constants/timeouts';

/**
 * The generic Cases plugin UI a Security "Add to case" action opens: the case selector modal, the
 * create-case form, the case-created toast and the case view. Type-specific parts (attachment
 * accordions, the pages that open the selector) belong to the consumers.
 */
export class SecurityCasesPage {
  readonly selectCaseModal: Locator;
  readonly createNewCaseFromModalButton: Locator;
  readonly createCaseNameInput: Locator;
  readonly createCaseDescriptionInput: Locator;
  readonly createCaseSubmitButton: Locator;
  readonly caseToastLink: Locator;
  readonly caseViewTabs: Locator;
  readonly attachmentsTab: Locator;
  readonly attachmentsContainer: Locator;

  constructor(private readonly page: ScoutPage) {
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

  /** The Activity comments of one attachment type, such as `security.indicator`. */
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
    await this.caseToastLink.waitFor({ state: 'visible', timeout: DATA_LOAD_TIMEOUT_MS });
    await this.caseToastLink.click();
    await this.waitForCaseView();
  }

  async navigateToCase(caseId: string): Promise<void> {
    await this.page.gotoApp(`security/cases/${caseId}`);
    await this.waitForCaseView();
  }

  /** `case-view-tabs` renders only once the case fetch resolves. */
  async waitForCaseView(): Promise<void> {
    await this.caseViewTabs.waitFor({ state: 'visible', timeout: DATA_LOAD_TIMEOUT_MS });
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
    await this.attachmentsTab.waitFor({ state: 'visible', timeout: DATA_LOAD_TIMEOUT_MS });
    await this.attachmentsTab.click();
    await this.attachmentsContainer.waitFor({ state: 'visible', timeout: DATA_LOAD_TIMEOUT_MS });
  }
}

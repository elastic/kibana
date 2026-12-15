/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Locator, ScoutPage } from '@kbn/scout-security';
import { APP_LOAD_TIMEOUT_MS } from '@kbn/scout-security';
import { INDICATOR_ATTACHMENT_TYPE } from '@kbn/cases-plugin/common';

const INDICATORS_APP = 'security/threat_intelligence/indicators';

export interface AbsoluteTimeRange {
  from: string;
  to: string;
}

const toTimerangeParam = ({ from, to }: AbsoluteTimeRange): string => {
  const range = `(from:'${from}',kind:absolute,to:'${to}')`;
  return `(global:(linkTo:!(timeline),timerange:${range}),timeline:(linkTo:!(global),timerange:${range}))`;
};

/**
 * Threat intelligence indicators page: the indicators grid, its row actions and the IOC flyout,
 * plus the Cases plugin's case selector, create-case form and case view that "Add to case" opens.
 */
export class IndicatorsPage {
  readonly table: Locator;
  readonly tableAddToCaseItem: Locator;
  readonly flyoutTakeActionButton: Locator;
  readonly flyoutAddToCaseItem: Locator;

  readonly selectCaseModal: Locator;
  readonly createNewCaseFromModalButton: Locator;
  readonly createCaseNameInput: Locator;
  readonly createCaseDescriptionInput: Locator;
  readonly createCaseSubmitButton: Locator;
  readonly caseToastLink: Locator;
  readonly caseViewTabs: Locator;
  readonly indicatorAttachments: Locator;

  constructor(private readonly page: ScoutPage) {
    this.table = page.testSubj.locator('tiIndicatorsTable');
    this.tableAddToCaseItem = page.testSubj.locator('tiIndicatorTableAddToCaseContextMenu');
    this.flyoutTakeActionButton = page.testSubj
      .locator('tiIndicatorFlyoutTakeActionButton')
      .getByRole('button', { name: 'Take action' });
    this.flyoutAddToCaseItem = page.testSubj.locator('tiIndicatorFlyoutAddToCaseContextMenu');

    this.selectCaseModal = page.testSubj.locator('all-cases-modal');
    this.createNewCaseFromModalButton = this.selectCaseModal.getByTestId(
      'cases-table-add-case-filter-bar'
    );
    this.createCaseNameInput = page.testSubj.locator('caseTitle').getByRole('textbox');
    this.createCaseDescriptionInput = page.testSubj.locator('caseDescription').getByRole('textbox');
    this.createCaseSubmitButton = page.testSubj.locator('create-case-submit');
    this.caseToastLink = page.testSubj.locator('toaster-content-case-view-link');
    this.caseViewTabs = page.testSubj.locator('case-view-tabs');
    this.indicatorAttachments = page.testSubj.locator(
      `comment-${INDICATOR_ATTACHMENT_TYPE}-${INDICATOR_ATTACHMENT_TYPE}`
    );
  }

  /** The grid row of the indicator whose name (its file hash) is `indicatorName`. */
  indicatorRow(indicatorName: string): Locator {
    return this.table.getByRole('row').filter({ hasText: indicatorName });
  }

  /** The select button of one case in the case selector modal. */
  selectCaseButton(caseId: string): Locator {
    return this.selectCaseModal.getByTestId(`cases-table-row-select-${caseId}`);
  }

  /** The indicator attachments of the open case that contain every one of `texts`. */
  indicatorAttachmentsWith(texts: readonly string[]): Locator {
    return texts.reduce(
      (attachments, text) => attachments.filter({ hasText: text }),
      this.indicatorAttachments
    );
  }

  async goto(timeRange: AbsoluteTimeRange): Promise<void> {
    await this.page.gotoApp(INDICATORS_APP, {
      params: { timerange: toTimerangeParam(timeRange) },
    });
    await this.table.waitFor({ state: 'visible', timeout: APP_LOAD_TIMEOUT_MS });
  }

  async openRowMoreActions(indicatorName: string): Promise<void> {
    await this.indicatorRow(indicatorName).getByTestId('tiIndicatorTableMoreActionsButton').click();
  }

  async openFlyoutTakeAction(indicatorName: string): Promise<void> {
    await this.indicatorRow(indicatorName).getByTestId('tiToggleIndicatorFlyoutButton').click();
    await this.flyoutTakeActionButton.click();
  }

  /** Opens the case selector from an "Add to case" item. */
  async openCaseSelector(addToCaseItem: Locator): Promise<void> {
    await addToCaseItem.click();
    await this.selectCaseModal.waitFor({ state: 'visible' });
  }

  async selectCase(caseId: string): Promise<void> {
    await this.selectCaseButton(caseId).click();
  }

  /** Creates a case from the case selector modal with real typing into the form. */
  async createCaseFromSelector(title: string, description: string): Promise<void> {
    await this.createNewCaseFromModalButton.click();
    await this.createCaseNameInput.fill(title);
    await this.createCaseDescriptionInput.fill(description);
    await this.createCaseSubmitButton.click();
  }

  /** Follows the "View case" link of the success toast and waits for the case view. */
  async openCaseFromToast(): Promise<void> {
    await this.caseToastLink.click();
    await this.caseViewTabs.waitFor({ state: 'visible', timeout: APP_LOAD_TIMEOUT_MS });
  }

  /** The id of the case currently open, read from the case view URL. */
  getOpenCaseId(): string {
    const url = this.page.url();
    const caseId = /\/cases\/([^/?#]+)/.exec(url)?.[1];
    if (caseId == null) {
      throw new Error(`Not on a case view, so no case id to read: ${url}`);
    }
    return caseId;
  }
}

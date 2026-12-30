/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Locator, ScoutPage } from '@kbn/scout-security';
import { SecurityCasesPage } from '@kbn/scout-security';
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
 * Threat intelligence indicators page: the indicators grid, its row actions and the IOC flyout.
 * The case selector, create-case form and case view that "Add to case" opens come from the
 * shared {@link SecurityCasesPage}.
 */
export class IndicatorsPage {
  readonly table: Locator;
  readonly tableAddToCaseItem: Locator;
  readonly flyoutTakeActionButton: Locator;
  readonly flyoutAddToCaseItem: Locator;
  readonly indicatorAttachments: Locator;
  private readonly cases: SecurityCasesPage;

  constructor(private readonly page: ScoutPage) {
    this.cases = new SecurityCasesPage(page);
    this.table = page.testSubj.locator('tiIndicatorsTable');
    this.tableAddToCaseItem = page.testSubj.locator('tiIndicatorTableAddToCaseContextMenu');
    this.flyoutTakeActionButton = page.testSubj
      .locator('tiIndicatorFlyoutTakeActionButton')
      .getByRole('button', { name: 'Take action' });
    this.flyoutAddToCaseItem = page.testSubj.locator('tiIndicatorFlyoutAddToCaseContextMenu');
    this.indicatorAttachments = this.cases.activityComments(INDICATOR_ATTACHMENT_TYPE);
  }

  /** The grid row of the indicator whose name (its file hash) is `indicatorName`. */
  indicatorRow(indicatorName: string): Locator {
    return this.table.getByRole('row').filter({ hasText: indicatorName });
  }

  selectCaseButton(caseId: string): Locator {
    return this.cases.selectCaseButton(caseId);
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
      // The grid renders only once the integrations check and the indicators search resolve.
      // gotoApp's default readiness timeout (30 s locally, 55 s on Cloud) stays under the test's.
      readyWhen: this.table,
    });
  }

  async openRowMoreActions(indicatorName: string): Promise<void> {
    await this.indicatorRow(indicatorName).getByTestId('tiIndicatorTableMoreActionsButton').click();
  }

  async openFlyoutTakeAction(indicatorName: string): Promise<void> {
    await this.indicatorRow(indicatorName).getByTestId('tiToggleIndicatorFlyoutButton').click();
    await this.flyoutTakeActionButton.click();
  }

  async openCaseSelector(addToCaseItem: Locator): Promise<void> {
    await addToCaseItem.click();
    await this.cases.selectCaseModal.waitFor({ state: 'visible' });
  }

  async selectCase(caseId: string): Promise<void> {
    await this.cases.selectCase(caseId);
  }

  async createCaseFromSelector(title: string, description: string): Promise<void> {
    await this.cases.openCreateCaseForm();
    await this.cases.fillCreateCaseForm(title, description);
    await this.cases.submitCreateCaseForm();
  }

  async openCaseFromToast(): Promise<void> {
    await this.cases.openCaseFromToast();
  }

  async getOpenCaseId(): Promise<string> {
    return this.cases.getOpenCaseId();
  }
}

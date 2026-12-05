/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage, Locator } from '@kbn/scout';
import { euiSelectors } from '@kbn/scout';

// The Intelligence page checks for indicators and integrations before it renders the table.
const INDICATORS_PAGE_TIMEOUT_MS = 30_000;

/**
 * Page object for the flyout_v2 IOC (indicator) flyout, opened from the Intelligence page, a case
 * indicator attachment or a `flyoutV2` URL.
 */
export class IocFlyout {
  /** Flyout title ("Indicator details"). FlyoutTitle suffixes the title test subject with "Text". */
  public readonly title: Locator;
  /** Indicator name under the title (the indicator value, e.g. its IP). */
  public readonly indicatorName: Locator;
  /** The whole IOC flyout (header blocks, tabs, footer). */
  public readonly root: Locator;
  /** Footer "Take action" button. */
  public readonly takeActionButton: Locator;
  /** "Investigate in Timeline" item of the Take action menu. */
  public readonly investigateInTimelineItem: Locator;
  /** "Add to existing case" item of the Take action menu. */
  public readonly addToCaseItem: Locator;
  /** "Add to block list" item of the Take action menu; enabled for file-hash indicators only. */
  public readonly addToBlockListItem: Locator;
  /** Toast shown once the indicator is attached to a case. */
  public readonly caseAttachedToast: Locator;
  /** Indicator name link of a `security.indicator` attachment on a case page. */
  public readonly caseAttachmentIndicatorName: Locator;

  private readonly page: ScoutPage;

  constructor(page: ScoutPage) {
    this.page = page;
    this.title = page.testSubj.locator('securitySolutionFlyoutIOCDetailsTitleText');
    this.indicatorName = page.testSubj.locator('tiFlyoutOverviewTitle');
    this.root = page.locator(euiSelectors.flyout.ROOT_SELECTOR, { has: this.title });
    this.takeActionButton = page.testSubj.locator('tiIndicatorFlyoutTakeActionButton');
    this.investigateInTimelineItem = page.testSubj.locator(
      'tiIndicatorFlyoutInvestigateInTimelineContextMenu'
    );
    this.addToCaseItem = page.testSubj.locator('tiIndicatorFlyoutAddToCaseContextMenu');
    this.addToBlockListItem = page.testSubj.locator('tiIndicatorFlyoutAddToBlockListContextMenu');
    this.caseAttachedToast = page.testSubj.locator('cases-toast-success-attach');
    this.caseAttachmentIndicatorName = page.testSubj.locator('tiCasesIndicatorName');
  }

  /** "View details" button of the indicators table row that contains the given text. */
  indicatorsTableOpenButton(rowText: string): Locator {
    return this.page.testSubj
      .locator('tiIndicatorsTable')
      .getByRole('row')
      .filter({ hasText: rowText })
      .getByTestId('tiToggleIndicatorFlyoutButton');
  }

  /** Open the Intelligence page and wait for its indicators table. */
  async navigateToIndicatorsPage() {
    await this.page.gotoApp('security/threat_intelligence');
    await this.page.testSubj
      .locator('tiIndicatorsTable')
      .waitFor({ state: 'visible', timeout: INDICATORS_PAGE_TIMEOUT_MS });
  }

  /** Take action → Investigate in Timeline. */
  async investigateInTimeline() {
    await this.takeActionButton.click();
    await this.investigateInTimelineItem.click();
  }

  /** Take action → Add to existing case → create a new case from the case selector. */
  async addToNewCase(title: string) {
    await this.takeActionButton.click();
    await this.addToCaseItem.click();
    await this.page.testSubj
      .locator('all-cases-modal')
      .locator('[data-test-subj="cases-table-add-case-filter-bar"]')
      .click();
    const createCaseFlyout = this.page.testSubj.locator('create-case-flyout');
    await createCaseFlyout.locator('[data-test-subj="caseTitle"] input').fill(title);
    await createCaseFlyout
      .locator('[data-test-subj="caseDescription"] textarea')
      .fill('Created by the Scout IOC flyout specs.');
    await createCaseFlyout.locator('[data-test-subj="create-case-submit"]').click();
  }

  /** Open a case's page in the Security app. */
  async navigateToCase(caseId: string) {
    await this.page.gotoApp(`security/cases/${caseId}`);
  }
}

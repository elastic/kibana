/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage, Locator } from '@kbn/scout';
import { euiSelectors } from '@kbn/scout';

/**
 * Page object for the prevalence tool overlay inside the flyout v2 document flyout.
 */
export class PrevalenceTool {
  /** Title link in the insights prevalence panel that opens the tool overlay. */
  public readonly titleLink: Locator;
  /** Clickable button in the tools flyout header showing the document icon and title. */
  public readonly toolsFlyoutTitle: Locator;
  /** Warning icon inside the tools flyout title button, confirming the document is an alert. */
  public readonly toolsFlyoutTitleAlertIcon: Locator;
  /** Prevalence table: one row per highlighted field, with alert, document, host and user counts. */
  public readonly table: Locator;
  /** Date range picker of the prevalence tool (EuiSuperDatePicker). */
  public readonly datePicker: Locator;
  /** Close (X) button of the tools flyout holding the prevalence tool. */
  public readonly closeButton: Locator;

  private readonly page: ScoutPage;

  constructor(page: ScoutPage) {
    this.page = page;
    this.titleLink = page.testSubj.locator('securitySolutionFlyoutInsightsPrevalenceTitleLink');
    this.toolsFlyoutTitle = page.testSubj.locator('securitySolutionFlyoutToolsFlyoutHeaderTitle');
    this.toolsFlyoutTitleAlertIcon = page.testSubj.locator(
      'securitySolutionFlyoutToolsFlyoutHeaderTitleIcon'
    );
    this.table = page.testSubj.locator('securitySolutionFlyoutPrevalenceDetailsTable');
    this.datePicker = page.testSubj.locator('securitySolutionFlyoutPrevalenceDetailsDatePicker');
    this.closeButton = page
      .locator(euiSelectors.flyout.ROOT_SELECTOR, { has: this.table })
      .locator(page.testSubj.locator('euiFlyoutCloseButton'));
  }

  /** Row of the prevalence table for the given field. */
  row(field: string): Locator {
    return this.table.locator('tr', { hasText: field });
  }

  /** Entity link (host or user flyout) in the value cell of the given field's row. */
  valueLink(field: string): Locator {
    return this.row(field).locator('[data-test-subj="securitySolutionFlyoutOpenFlyoutLink"]');
  }

  /** Set an absolute date range in the date picker (dates as the picker shows them) and apply it. */
  async setAbsoluteRange(start: string, end: string) {
    // A relative range ("Last 30 days") shows as one label until it is opened into start/end dates.
    // Showing the dates opens the start date popover, and popovers can stay open side by side, so
    // each tab and input is found through its "Start date" / "End date" label.
    await this.datePicker.locator('[data-test-subj="superDatePickerShowDatesButton"]').click();
    for (const [label, popoverButton, value] of [
      ['Start date', 'superDatePickerstartDatePopoverButton', start],
      ['End date', 'superDatePickerendDatePopoverButton', end],
    ]) {
      const absoluteTab = this.page.getByRole('tab', { name: `${label}: Absolute` });
      if (!(await absoluteTab.isVisible())) {
        await this.datePicker.locator(`[data-test-subj="${popoverButton}"]`).click();
      }
      await absoluteTab.click();
      const panelId = await absoluteTab.getAttribute('aria-controls');
      const input = this.page
        .locator(`[id="${panelId}"]`)
        .locator('[data-test-subj="superDatePickerAbsoluteDateInput"]');
      await input.fill(value);
      await input.press('Enter');
    }
    await this.datePicker.locator('[data-test-subj="superDatePickerApplyTimeButton"]').click();
  }
}

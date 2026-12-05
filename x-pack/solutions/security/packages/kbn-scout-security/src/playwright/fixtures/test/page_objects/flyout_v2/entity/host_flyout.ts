/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage, Locator } from '@kbn/scout';
import { euiSelectors } from '@kbn/scout';

/**
 * Page object for the flyout_v2 host entity flyout, opened via `services.overlays.openSystemFlyout`
 * from a `host.name` value (e.g. the alerts table host-details cell or the document flyout entities
 * section).
 *
 * Covers the host flyout entry point and its alerts insight tool.
 */
export class HostFlyout {
  /** Header container. */
  public readonly header: Locator;
  /** Title text (the host name). Scoped to the header to disambiguate from a parent document flyout. */
  public readonly title: Locator;
  /** Link around the title to the Hosts details page, for an entity without a store record. */
  public readonly titleLink: Locator;
  /** Link that opens the Alerts insight tool. */
  public readonly alertsInsightLink: Locator;
  /** Root of the stacked Alerts insight tool flyout. */
  public readonly alertsInsightsTool: Locator;
  /** Title of the Alerts insight tool's header; it opens the host flyout. */
  public readonly alertsInsightsToolTitle: Locator;
  /** Alerts table rendered inside the Alerts insight tool. */
  public readonly alertsInsightsToolTable: Locator;
  /** "Copy link to Entity Analytics" button in the header actions. */
  public readonly copyLinkButton: Locator;
  /** EUI "Back" button, shown when the host flyout replaced another flyout of its group. */
  public readonly backButton: Locator;
  /** "Observed attributes" accordion (data from the default Security data view). */
  public readonly observedData: Locator;
  /** Number of alerts in the alerts insight. */
  public readonly alertsInsightCount: Locator;
  /** "Observed" / "Entity Store" source badge. */
  public readonly sourceBadge: Locator;
  /** Title link of the risk summary's entity risk inputs panel; it opens the risk inputs tool. */
  public readonly riskInputsLink: Locator;
  /** Root of the stacked risk inputs tool flyout. */
  public readonly riskInputsTool: Locator;
  /** Title of the risk inputs tool's header; it opens the host flyout. */
  public readonly riskInputsToolTitle: Locator;
  /** Footer "Take action" button. */
  public readonly takeActionButton: Locator;
  /** "Investigate in Timeline" item of the Take action menu. */
  public readonly investigateInTimelineItem: Locator;

  constructor(page: ScoutPage) {
    this.header = page.testSubj.locator('host-panel-header');
    this.title = this.header.locator('[data-test-subj="flyoutTitleText"]');
    this.titleLink = this.header.locator('a', {
      has: page.testSubj.locator('flyoutTitleText'),
    });
    this.observedData = page.testSubj.locator('observedEntity-accordion');
    this.sourceBadge = page.testSubj.locator('host-panel-header-observed-badge');
    this.alertsInsightCount = page.testSubj.locator('securitySolutionFlyoutInsightsAlertsCount');
    this.takeActionButton = page.testSubj
      .locator('take-action-button')
      .getByRole('button', { name: 'Take action' });
    this.investigateInTimelineItem = page.testSubj.locator(
      'investigate-in-timeline-take-action-button'
    );
    this.alertsInsightLink = page.testSubj.locator('securitySolutionFlyoutInsightsAlertsTitleLink');
    this.riskInputsLink = page.testSubj.locator('entityRiskInputsTitleLink');
    this.riskInputsTool = page.testSubj.locator('securitySolutionFlyoutRiskInputsTool');
    this.riskInputsToolTitle = page
      .locator(euiSelectors.flyout.ROOT_SELECTOR, { has: this.riskInputsTool })
      .getByTestId('securitySolutionFlyoutToolsFlyoutHeaderTitle');
    this.alertsInsightsTool = page.testSubj.locator('alertsInsightsTool');
    this.alertsInsightsToolTitle = page
      .locator(euiSelectors.flyout.ROOT_SELECTOR, { has: this.alertsInsightsTool })
      .getByTestId('securitySolutionFlyoutToolsFlyoutHeaderTitle');
    this.alertsInsightsToolTable = page.testSubj.locator(
      'securitySolutionFlyoutAlertsFindingsTable'
    );
    this.copyLinkButton = page.testSubj.locator('entity-analytics-flyout-copy-link');
    this.backButton = page
      .locator(euiSelectors.flyout.ROOT_SELECTOR, { has: this.header })
      .locator(page.testSubj.locator('euiFlyoutMenuBackButton'));
  }

  /** Wait for the host flyout to be visible and its header rendered. */
  async waitForHostFlyout() {
    await this.header.waitFor({ state: 'visible', timeout: 15_000 });
  }

  /** Open the Alerts insight tool from the entity-insight section. */
  async openAlertsInsightTool() {
    await this.alertsInsightLink.click();
    await this.alertsInsightsTool.waitFor({ state: 'visible', timeout: 15_000 });
  }

  /** Expand the alert row identified by its rule name. */
  alertsInsightsToolExpandRow(ruleName: string): Locator {
    return this.alertsInsightsToolTable
      .getByRole('row')
      .filter({ hasText: ruleName })
      .getByTestId('securitySolutionFlyoutAlertsFindingsTableExpandButton');
  }

  /** The expand button of the risk input row of the alert raised by `ruleName`. */
  riskInputExpandButton(ruleName: string): Locator {
    return this.riskInputsTool
      .getByRole('row')
      .filter({ hasText: ruleName })
      .getByTestId('risk-input-alert-preview-button');
  }

  /** Open the footer Take action menu and pick "Investigate in Timeline". */
  async investigateInTimeline() {
    await this.takeActionButton.click();
    await this.investigateInTimelineItem.click();
  }
}

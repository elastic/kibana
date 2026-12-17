/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage, Locator } from '@kbn/scout';

/**
 * Page object for the flyout_v2 user entity flyout, opened via `services.overlays.openSystemFlyout`
 * from a `user.name` value (e.g. the alerts table user-details cell or the document flyout entities
 * section).
 *
 * Covers the user flyout entry point.
 */
export class UserFlyout {
  /** Header container. */
  public readonly header: Locator;
  /** Title text (the user name). Scoped to the header to disambiguate from a parent document flyout. */
  public readonly title: Locator;
  /** Link around the title to the Users details page, for an entity without a store record. */
  public readonly titleLink: Locator;

  /** "Observed attributes" accordion (data from the default Security data view). */
  public readonly observedData: Locator;
  /** "Observed" / "Entity Store" source badge. */
  public readonly sourceBadge: Locator;
  /** Number of alerts in the alerts insight. */
  public readonly alertsInsightCount: Locator;
  /** Footer "Take action" button. */
  public readonly takeActionButton: Locator;
  /** "Investigate in Timeline" item of the Take action menu. */
  public readonly investigateInTimelineItem: Locator;

  constructor(page: ScoutPage) {
    this.header = page.testSubj.locator('user-panel-header');
    this.sourceBadge = page.testSubj.locator('user-panel-header-observed-badge');
    this.title = this.header.locator('[data-test-subj="flyoutTitleText"]');
    this.titleLink = this.header.locator('a', {
      has: page.testSubj.locator('flyoutTitleText'),
    });
    this.observedData = page.testSubj.locator('observedEntity-accordion');
    this.alertsInsightCount = page.testSubj.locator('securitySolutionFlyoutInsightsAlertsCount');
    this.takeActionButton = page.testSubj
      .locator('take-action-button')
      .getByRole('button', { name: 'Take action' });
    this.investigateInTimelineItem = page.testSubj.locator(
      'investigate-in-timeline-take-action-button'
    );
  }

  /** Wait for the user flyout to be visible and its header rendered. */
  async waitForUserFlyout() {
    await this.header.waitFor({ state: 'visible', timeout: 15_000 });
  }

  /** Open the footer Take action menu and pick "Investigate in Timeline". */
  async investigateInTimeline() {
    await this.takeActionButton.click();
    await this.investigateInTimelineItem.click();
  }
}

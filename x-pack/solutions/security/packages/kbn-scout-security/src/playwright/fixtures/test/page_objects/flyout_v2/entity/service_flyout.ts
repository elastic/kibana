/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage, Locator } from '@kbn/scout';

const FLYOUT_OPEN_TIMEOUT_MS = 15_000;

/**
 * Page object for the flyout_v2 service entity flyout, opened from a `service.name` value, the
 * Entity Analytics page or a `flyoutV2` URL.
 */
export class ServiceFlyout {
  /** Header container. */
  public readonly header: Locator;
  /** Title text (the service name). */
  public readonly title: Locator;
  /** "Copy link to Entity Analytics" button in the header actions. */
  public readonly copyLinkButton: Locator;
  /** Last seen date, shown only when the service has no entity store record. */
  public readonly lastSeen: Locator;
  /** "Observed" / "Entity Store" source badge. */
  public readonly sourceBadge: Locator;
  /** "Observed attributes" accordion (data from the default Security data view). */
  public readonly observedData: Locator;
  /** Footer "Take action" button. */
  public readonly takeActionButton: Locator;
  /** "Investigate in Timeline" item of the Take action menu. */
  public readonly investigateInTimelineItem: Locator;

  constructor(page: ScoutPage) {
    this.header = page.testSubj.locator('service-panel-header');
    this.title = this.header.locator('[data-test-subj="flyoutTitleText"]');
    this.copyLinkButton = page.testSubj.locator('entity-analytics-flyout-copy-link');
    this.lastSeen = page.testSubj.locator('service-panel-header-lastSeen');
    this.sourceBadge = page.testSubj.locator('service-panel-header-observed-badge');
    this.observedData = page.testSubj.locator('observedEntity-accordion');
    this.takeActionButton = page.testSubj
      .locator('take-action-button')
      .getByRole('button', { name: 'Take action' });
    this.investigateInTimelineItem = page.testSubj.locator(
      'investigate-in-timeline-take-action-button'
    );
  }

  /** Wait for the service flyout to be visible and its header rendered. */
  async waitForServiceFlyout() {
    await this.header.waitFor({ state: 'visible', timeout: FLYOUT_OPEN_TIMEOUT_MS });
  }

  /** Open the footer Take action menu and pick "Investigate in Timeline". */
  async investigateInTimeline() {
    await this.takeActionButton.click();
    await this.investigateInTimelineItem.click();
  }
}

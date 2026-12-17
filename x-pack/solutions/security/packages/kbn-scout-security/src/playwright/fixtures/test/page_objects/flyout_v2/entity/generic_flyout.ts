/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage, Locator } from '@kbn/scout';

const FLYOUT_OPEN_TIMEOUT_MS = 15_000;

/**
 * Page object for the flyout_v2 generic entity flyout, which shows one entity store v2 record that
 * is not a host, user or service (e.g. a cloud resource from the asset inventory).
 */
export class GenericFlyout {
  /** Header container. */
  public readonly header: Locator;
  /** Title text (the entity name). */
  public readonly title: Locator;
  /** Error prompt shown when the entity can't be loaded. */
  public readonly errorPrompt: Locator;
  /** Asset criticality level badge in the accordion. */
  public readonly criticalityLevel: Locator;
  /** Button that opens the asset criticality modal. */
  public readonly criticalityChangeButton: Locator;
  /** Footer. */
  public readonly footer: Locator;

  constructor(private readonly page: ScoutPage) {
    this.header = page.testSubj.locator('generic-panel-header');
    this.title = this.header.locator('[data-test-subj="flyoutTitleText"]');
    this.errorPrompt = page.testSubj.locator('generic-right-flyout-error-prompt');
    this.criticalityLevel = page.testSubj.locator('asset-criticality-level');
    this.criticalityChangeButton = page.testSubj.locator('asset-criticality-change-btn');
    this.footer = page.testSubj.locator('generic-entity-flyout-footer');
  }

  /** Wait for the generic flyout to be visible and its header rendered. */
  async waitForGenericFlyout() {
    await this.header.waitFor({ state: 'visible', timeout: FLYOUT_OPEN_TIMEOUT_MS });
  }

  /** Picks a criticality level (its display name, e.g. "High Impact") in the accordion. */
  async setCriticality(levelName: string) {
    await this.criticalityChangeButton.click();
    await this.page.testSubj.click('asset-criticality-modal-select');
    await this.page.getByRole('option', { name: levelName }).click();
    await this.page.testSubj.click('asset-criticality-modal-save-btn');
    await this.page.testSubj.waitForSelector('asset-criticality-modal-save-btn', {
      state: 'hidden',
    });
  }
}

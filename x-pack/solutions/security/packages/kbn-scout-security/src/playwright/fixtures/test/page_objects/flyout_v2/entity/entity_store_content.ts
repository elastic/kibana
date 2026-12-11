/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage, Locator } from '@kbn/scout';

/**
 * Page object for the parts the host, user and service flyouts render from an entity store v2
 * record: the summary grid (entity id, asset criticality) and the Overview / Table tabs.
 */
export class EntityStoreContent {
  /** Entity ID cell of the summary grid. */
  public readonly entityIdCell: Locator;
  /** Asset criticality badge of the summary grid. */
  public readonly criticalityBadge: Locator;
  /** Chevron shown next to the criticality badge when it can be edited. */
  public readonly criticalityEditChevron: Locator;
  /** The asset criticality modal's level picker. */
  public readonly criticalityModalSelect: Locator;
  /** The asset criticality modal's Save button. */
  public readonly criticalityModalSaveButton: Locator;
  /** Overview tab. */
  public readonly overviewTab: Locator;
  /** Table tab. */
  public readonly tableTab: Locator;
  /** Content of the Table tab (the stored record's fields). */
  public readonly tableContent: Locator;

  constructor(private readonly page: ScoutPage) {
    this.entityIdCell = page.testSubj.locator('entityIdCell');
    // The criticality modal shows the same badge for its selected value: read this one with the
    // modal closed.
    this.criticalityBadge = page.testSubj.locator('asset-criticality-badge');
    this.criticalityEditChevron = page.testSubj.locator('asset-criticality-edit-chevron');
    this.criticalityModalSelect = page.testSubj.locator('asset-criticality-modal-select');
    this.criticalityModalSaveButton = page.testSubj.locator('asset-criticality-modal-save-btn');
    this.overviewTab = page.testSubj.locator('securitySolutionFlyoutEntityPanelOverviewTab');
    this.tableTab = page.testSubj.locator('securitySolutionFlyoutEntityPanelTableTab');
    this.tableContent = page.testSubj.locator('securitySolutionFlyoutEntityPanelTableContent');
  }

  /** Picks a criticality level (its display name, e.g. "High Impact") in the summary grid. */
  async setCriticality(levelName: string) {
    await this.criticalityEditChevron.click();
    await this.criticalityModalSelect.click();
    await this.page.getByRole('option', { name: levelName }).click();
    await this.criticalityModalSaveButton.click();
    await this.criticalityModalSaveButton.waitFor({ state: 'hidden' });
  }
}

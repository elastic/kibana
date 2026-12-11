/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage, Locator } from '@kbn/scout';
import { euiSelectors } from '@kbn/scout';

/**
 * Page object for the correlations tool overlay inside the flyout v2 document flyout.
 * Covers both the summary row in the Insights section and the full tool overlay panel.
 */
export class CorrelationsTool {
  /** Title link in the insights correlations panel that opens the tool overlay. */
  public readonly titleLink: Locator;
  /** Header row of the tools flyout — use to confirm the overlay is open. */
  public readonly toolsFlyoutHeader: Locator;
  /**
   * EUI Back button of the tools flyout. Scoped to the flyout holding the tools header: flyouts
   * backgrounded in the same history group keep their own (off-screen) Back button.
   */
  public readonly backButton: Locator;

  // --- Sections inside the correlations tool overlay ---
  /** Alerts table inside the "related by source event" section (visible when expanded). */
  public readonly sameSourceAlertsSectionTable: Locator;
  /** Expand button on the first alert row in the sameSource table. */
  public readonly sameSourceAlertsSectionFirstPreviewButton: Locator;

  /** Alerts table inside the "related by session" section (visible when expanded). */
  public readonly sessionAlertsSectionTable: Locator;
  /** Expand button on the first alert row in the session table. */
  public readonly sessionAlertsSectionFirstPreviewButton: Locator;

  /** Title of the "related by source event" section, e.g. "1 alert related by source event". */
  public readonly sameSourceAlertsSectionTitle: Locator;
  /** Table of the cases the alert is attached to ("Related cases" section). */
  public readonly casesSectionTable: Locator;
  /** Table of the attacks the alert belongs to ("Related attacks" section). */
  public readonly relatedAttacksSectionTable: Locator;
  /** Preview buttons of the related attack rows; each opens the attack as a child flyout. */
  public readonly relatedAttacksPreviewButtons: Locator;

  constructor(page: ScoutPage) {
    this.titleLink = page.testSubj.locator('securitySolutionFlyoutCorrelationsTitleLink');
    this.toolsFlyoutHeader = page.testSubj.locator('securitySolutionFlyoutToolsFlyoutHeader');
    this.backButton = page
      .locator(euiSelectors.flyout.ROOT_SELECTOR, { has: this.toolsFlyoutHeader })
      .locator(page.testSubj.locator('euiFlyoutMenuBackButton'));
    this.sameSourceAlertsSectionTable = page.testSubj.locator(
      'securitySolutionFlyoutCorrelationsDetailsAlertsBySourceSectionTable'
    );
    this.sameSourceAlertsSectionFirstPreviewButton = page.testSubj.locator(
      'securitySolutionFlyoutCorrelationsDetailsAlertsBySourceSectionAlertPreviewButton'
    );
    this.sessionAlertsSectionTable = page.testSubj.locator(
      'securitySolutionFlyoutCorrelationsDetailsAlertsBySessionSectionTable'
    );
    this.sessionAlertsSectionFirstPreviewButton = page.testSubj.locator(
      'securitySolutionFlyoutCorrelationsDetailsAlertsBySessionSectionAlertPreviewButton'
    );
    this.sameSourceAlertsSectionTitle = page.testSubj.locator(
      'securitySolutionFlyoutCorrelationsDetailsAlertsBySourceSectionTitleText'
    );
    this.casesSectionTable = page.testSubj.locator(
      'securitySolutionFlyoutCorrelationsDetailsCasesSectionTable'
    );
    this.relatedAttacksSectionTable = page.testSubj.locator(
      'securitySolutionFlyoutCorrelationsDetailsRelatedAttacksSectionTable'
    );
    this.relatedAttacksPreviewButtons = page.testSubj.locator(
      'securitySolutionFlyoutCorrelationsDetailsRelatedAttacksSectionAlertPreviewButton'
    );
  }
}

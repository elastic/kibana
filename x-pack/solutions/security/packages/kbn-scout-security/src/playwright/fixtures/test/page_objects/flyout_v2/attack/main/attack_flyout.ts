/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage, Locator } from '@kbn/scout';

const CORRELATIONS_TABLE_TEST_ID = 'attack-flyout-v2-correlations-tool-table';

/**
 * Page object for the flyout_v2 attack flyout (an attack discovery document) and the tools it
 * opens. The flyout opens from the attacks table, a case attachment, the attack redirect URL or a
 * `flyoutV2` / legacy `flyout` URL param.
 */
export class AttackFlyout {
  /** Attack title text. FlyoutTitle suffixes the header title test subject with "Text". */
  public readonly title: Locator;

  // --- Overview tab, Insights section ---
  public readonly insightsSectionHeader: Locator;
  public readonly insightsSectionContent: Locator;
  /** Title link of the Insights "Correlation" panel; opens the correlations tool. */
  public readonly correlationsLink: Locator;
  /** Title link of the Insights "Entities" panel; opens the entities tool. */
  public readonly entitiesLink: Locator;

  // --- Correlations tool ---
  /** Body of the correlations tool (alerts related to the attack). */
  public readonly correlationsTool: Locator;
  /** Table of the attack's related alerts. */
  public readonly correlationsTable: Locator;
  /** Preview (expand) buttons of the related alert rows; each opens the alert as a child flyout. */
  public readonly correlationsAlertPreviewButtons: Locator;

  // --- Entities tool ---
  /** Body of the entities tool (hosts and users of the related alerts). */
  public readonly entitiesTool: Locator;
  /** Host section of the entities tool; its title link opens the host entity flyout. */
  public readonly entitiesToolHostDetails: Locator;
  public readonly entitiesToolHostLink: Locator;
  /** User section of the entities tool; its title link opens the user entity flyout. */
  public readonly entitiesToolUserDetails: Locator;
  public readonly entitiesToolUserLink: Locator;

  constructor(page: ScoutPage) {
    this.title = page.testSubj.locator('attack-flyout-v2-header-titleText');

    this.insightsSectionHeader = page.testSubj.locator(
      'attack-flyout-v2-overview-insights-sectionHeader'
    );
    this.insightsSectionContent = page.testSubj.locator(
      'attack-flyout-v2-overview-insights-sectionContent'
    );
    this.correlationsLink = page.testSubj.locator(
      'attack-flyout-v2-overview-insights-correlationsTitleLink'
    );
    this.entitiesLink = page.testSubj.locator(
      'attack-flyout-v2-overview-insights-entitiesTitleLink'
    );

    this.correlationsTool = page.testSubj.locator('attack-flyout-v2-correlations-tool');
    this.correlationsTable = page.testSubj.locator(`${CORRELATIONS_TABLE_TEST_ID}Table`);
    this.correlationsAlertPreviewButtons = page.testSubj.locator(
      `${CORRELATIONS_TABLE_TEST_ID}AlertPreviewButton`
    );

    this.entitiesTool = page.testSubj.locator('attack-flyout-v2-entities-tool');
    this.entitiesToolHostDetails = this.entitiesTool.locator(
      '[data-test-subj="securitySolutionFlyoutHostsDetailsPanel"]'
    );
    this.entitiesToolHostLink = this.entitiesTool.locator(
      '[data-test-subj="securitySolutionFlyoutHostsDetailsTitleLink"]'
    );
    this.entitiesToolUserDetails = this.entitiesTool.locator(
      '[data-test-subj="securitySolutionFlyoutUsersDetailsPanel"]'
    );
    this.entitiesToolUserLink = this.entitiesTool.locator(
      '[data-test-subj="securitySolutionFlyoutUsersDetailsTitleLink"]'
    );
  }

  /**
   * Expand the Insights section and wait for its content. Specs run in fresh browser contexts
   * where the section is collapsed by default, so this always clicks the header.
   */
  async expandInsightsSection() {
    await this.insightsSectionHeader.click();
    await this.insightsSectionContent.waitFor({ state: 'visible' });
  }
}

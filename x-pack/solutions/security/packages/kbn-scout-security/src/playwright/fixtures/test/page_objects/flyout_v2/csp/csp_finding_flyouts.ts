/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage, Locator } from '@kbn/scout';

const FINDINGS_PAGE_PATH = 'security/cloud_security_posture/findings';

/**
 * Page object for the flyout_v2 CSP finding flyouts (misconfiguration and vulnerability): opened
 * from the findings pages, or as children of an entity flyout's Misconfigurations and
 * Vulnerabilities tools.
 *
 * The finding flyouts' headers have no dedicated test id, so a finding flyout is found by its
 * title text.
 */
export class CspFindingFlyouts {
  /** Title link of the entity flyout's Misconfigurations insight; it opens the tool. */
  public readonly misconfigurationsInsightLink: Locator;
  /** Title link of the host flyout's Vulnerabilities insight; it opens the tool. */
  public readonly vulnerabilitiesInsightLink: Locator;
  /** Root of the Misconfigurations tool. */
  public readonly misconfigurationsTool: Locator;
  /** Root of the Vulnerabilities tool. */
  public readonly vulnerabilitiesTool: Locator;
  /** Rows of the Vulnerabilities findings page's data grid. */
  public readonly vulnerabilitiesPageRows: Locator;

  constructor(private readonly page: ScoutPage) {
    this.misconfigurationsInsightLink = page.testSubj.locator(
      'securitySolutionFlyoutInsightsMisconfigurationsTitleLink'
    );
    this.vulnerabilitiesInsightLink = page.testSubj.locator(
      'securitySolutionFlyoutInsightsVulnerabilitiesTitleLink'
    );
    this.misconfigurationsTool = page.testSubj.locator('misconfigurationInsightsTool');
    this.vulnerabilitiesTool = page.testSubj.locator('vulnerabilityInsightsTool');
    this.vulnerabilitiesPageRows = page.testSubj
      .locator('latest_vulnerabilities_table')
      .getByRole('row');
  }

  async navigateToVulnerabilitiesPage() {
    await this.page.gotoApp(`${FINDINGS_PAGE_PATH}/vulnerabilities`);
  }

  /** The title of the finding flyout whose title is `title`. */
  findingTitle(title: string): Locator {
    return this.page.testSubj.locator('flyoutTitleText').filter({ hasText: title });
  }

  /** The preview button of the Misconfigurations tool row that shows `text`. */
  misconfigurationPreviewButton(text: string): Locator {
    return this.misconfigurationsTool
      .getByRole('row')
      .filter({ hasText: text })
      .getByRole('button', { name: 'Preview finding details' });
  }

  /** The preview button of the Vulnerabilities tool row that shows `text`. */
  vulnerabilityPreviewButton(text: string): Locator {
    return this.vulnerabilitiesTool
      .getByRole('row')
      .filter({ hasText: text })
      .getByRole('button', { name: 'Preview vulnerability details' });
  }

  /** The expand button of the Vulnerabilities findings page row that shows `text`. */
  vulnerabilitiesPageExpandButton(text: string): Locator {
    return this.vulnerabilitiesPageRows
      .filter({ hasText: text })
      .getByTestId('docTableExpandToggleColumn');
  }
}

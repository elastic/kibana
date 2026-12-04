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

  private readonly page: ScoutPage;

  constructor(page: ScoutPage) {
    this.page = page;
    this.title = page.testSubj.locator('securitySolutionFlyoutIOCDetailsTitleText');
    this.indicatorName = page.testSubj.locator('tiFlyoutOverviewTitle');
    this.root = page.locator(euiSelectors.flyout.ROOT_SELECTOR, { has: this.title });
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
}

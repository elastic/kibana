/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage, Locator } from '@kbn/scout';

const PAGE_URL = 'security/entity_analytics_overview';

const OVERVIEW_SECTION_TITLES = [
  'Risk posture',
  'Top riskiest entities',
  'Needs attention',
  'Watchlists',
  'Asset criticality',
] as const;

export type OverviewSectionTitle = (typeof OVERVIEW_SECTION_TITLES)[number];

export class EntityAnalyticsOverviewPage {
  public readonly sectionTitles = OVERVIEW_SECTION_TITLES;
  public readonly emptyPrompt: Locator;

  constructor(private readonly page: ScoutPage) {
    this.emptyPrompt = this.page.testSubj.locator('entityStoreDisabledEmptyPrompt');
  }

  /** Opens the page and waits for the first section, or for the empty prompt. */
  async goto(): Promise<void> {
    await this.page.gotoApp(PAGE_URL, {
      readyWhen: this.section('Risk posture').or(this.emptyPrompt),
    });
  }

  /** A section panel by its title. */
  section(title: OverviewSectionTitle): Locator {
    return this.page.getByRole('region', { name: title, exact: true });
  }

  /** A link inside a section, by its visible text. */
  sectionLink(title: OverviewSectionTitle, name: string | RegExp): Locator {
    return this.section(title).getByRole('link', { name });
  }

  timeRangeButton(value: '24h' | '7d' | '30d'): Locator {
    return this.page.testSubj.locator(`eaTimeRange-${value}`);
  }

  async selectTimeRange(value: '24h' | '7d' | '30d'): Promise<void> {
    await this.timeRangeButton(value).click();
    await this.page.waitForURL((url) => url.searchParams.get('eaTimeRange') === value);
  }
}

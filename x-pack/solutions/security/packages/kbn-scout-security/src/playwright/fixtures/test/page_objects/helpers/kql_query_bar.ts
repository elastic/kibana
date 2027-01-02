/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Locator, ScoutPage } from '@kbn/scout';

/**
 * The KQL query bar of the Define step, including its saved query menu. Rule types with their own
 * query editor (EQL, ES|QL) and machine learning rules do not render it.
 */
export class KqlQueryBar {
  readonly input: Locator;
  /** The "Load saved query dynamically" checkbox row. It is hidden while the rule has no saved query. */
  readonly loadQueryDynamicallyField: Locator;
  readonly loadQueryDynamicallyCheckbox: Locator;
  private readonly menuButton: Locator;
  private readonly loadSavedQueryButton: Locator;
  private readonly applySavedQueryButton: Locator;

  constructor(private readonly page: ScoutPage) {
    const queryBar = this.page.testSubj.locator('detectionEngineStepDefineRuleQueryBar');
    this.input = queryBar.getByTestId('queryInput');
    this.menuButton = queryBar.getByTestId('showQueryBarMenu');
    this.loadQueryDynamicallyField = this.page.testSubj.locator(
      'detectionEngineStepDefineRuleShouldLoadQueryDynamically'
    );
    this.loadQueryDynamicallyCheckbox = this.loadQueryDynamicallyField.getByRole('checkbox');
    this.loadSavedQueryButton = this.page.testSubj.locator('saved-query-management-load-button');
    this.applySavedQueryButton = this.page.testSubj.locator(
      'saved-query-management-apply-changes-button'
    );
  }

  /** Picks a saved query by its title in the query bar menu and applies it. */
  async loadSavedQuery(title: string): Promise<void> {
    await this.menuButton.click();
    await this.loadSavedQueryButton.click();
    await this.page.testSubj.locator(`load-saved-query-${title}-button`).click();
    await this.applySavedQueryButton.click();
  }

  /** Checks or unchecks "Load saved query dynamically". Does nothing when the box already has that state. */
  async setLoadQueryDynamically(checked: boolean): Promise<void> {
    await this.loadQueryDynamicallyCheckbox.setChecked(checked);
  }

  /** Types at the end of the query. The query bar ignores `fill()` because it syncs from React props. */
  async appendToQuery(text: string): Promise<void> {
    await this.input.click();
    await this.page.keyboard.press('End');
    await this.input.pressSequentially(text);
  }

  /** Replaces the query. The query bar ignores `fill()` because it syncs from React props. */
  async replaceQuery(text: string): Promise<void> {
    await this.input.click();
    await this.page.keyboard.press('ControlOrMeta+a');
    await this.page.keyboard.press('Backspace');
    await this.input.pressSequentially(text);
  }
}

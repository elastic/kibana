/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaUrl, Locator, ScoutPage } from '@kbn/scout-oblt';
import { APP_MENU_TEST_SUBJECTS, getAppMenuItemTestSubj } from '@kbn/app-header/test_subjects';
import type { ProfilingSchema } from '@kbn/profiling-utils';
import { EXTENDED_TIMEOUT } from '..';

export class FunctionsPage {
  public co2PerKWHField: Locator;
  public datacenterPUEField: Locator;
  public perCPUWattX86Field: Locator;
  public saveChangesButton: Locator;
  constructor(
    public readonly page: ScoutPage,
    private readonly kbnUrl: KibanaUrl
  ) {
    this.co2PerKWHField = this.page.getByTestId(
      'management-settings-editField-profiling.co2PerKWH'
    );
    this.datacenterPUEField = this.page.getByTestId(
      'management-settings-editField-profiling.datacenterPUE'
    );
    this.perCPUWattX86Field = this.page.getByTestId(
      'management-settings-editField-profiling.perCPUWattX86'
    );
    this.saveChangesButton = this.page.getByTestId('management-settings-saveChangesButton');
  }

  async goto() {
    await this.page.goto(`${this.kbnUrl.app('profiling')}/functions`);

    await this.waitForDifferentialTopNFunctionsTab();
  }

  async gotoWithTimeRange(
    rangeFrom: string,
    rangeTo: string,
    { schema }: { schema?: ProfilingSchema } = {}
  ) {
    const searchParams = new URLSearchParams({ rangeFrom, rangeTo, ...(schema && { schema }) });
    await this.page.goto(`${this.kbnUrl.app('profiling')}/functions?${searchParams}`);
    await this.waitForDifferentialTopNFunctionsTab();
  }

  /*
   * Waits for the Differential TopN functions tab to be visible
   */
  private async waitForDifferentialTopNFunctionsTab() {
    await this.page
      .getByRole('tab', { name: 'Differential TopN functions' })
      .waitFor({ timeout: EXTENDED_TIMEOUT });
  }

  // TopN Functions methods
  async getTopNFunctionsRow(rowIndex: number) {
    return this.page.locator(`[data-grid-row-index="${rowIndex}"]`);
  }

  async getTopNFunctionsCell(rowIndex: number, cellIndex: number) {
    return this.page.locator(
      `[data-grid-row-index="${rowIndex}"] [data-gridcell-column-index="${cellIndex}"]`
    );
  }

  async clickTopNFunctionsActionButton(rowIndex: number) {
    const firstRowSelector = `[data-grid-row-index="${rowIndex}"] [data-test-subj="dataGridRowCell"]`;
    await this.page
      .locator(firstRowSelector)
      .getByTestId('profilingTopNFunctionsGridButton')
      .click();
  }

  async getNoDataPrompt() {
    return this.page.getByTestId('profilingNoDataPrompt');
  }

  // Frame Information Window methods
  async getFrameInformationWindow() {
    return this.page.getByTestId('frameInformationWindow');
  }

  async getFrameInformationRow(key: string) {
    return this.page.getByTestId(`informationRows_${key}`);
  }

  async getImpactEstimateRow(key: string) {
    return this.page.getByTestId(`impactEstimates_${key}`);
  }

  async clickFirstRowActionButton(firstRowSelector: string) {
    await this.page
      .locator(firstRowSelector)
      .getByTestId('profilingTopNFunctionsGridButton')
      .click();
    await this.page.getByText('Frame information').waitFor({ state: 'visible' });
    await this.page.getByText('Impact estimates').waitFor({ state: 'visible' });
  }

  async getFrameInformationLocator(parentKey: string, key: string) {
    return this.page.getByTestId(`${parentKey}_${key}`);
  }

  // KQL Filter methods
  async addKqlFilter(key: string, value: string) {
    // Use the specific table search input
    await this.page.getByTestId('tableSearchInput').clear();
    await this.page.getByTestId('tableSearchInput').fill(`${key}:"${value}"`);
    await this.page.keyboard.press('Enter');
  }

  async clearKqlFilter() {
    await this.page.getByTestId('tableSearchInput').clear();
    await this.page.keyboard.press('Enter');
  }

  // Differential TopN Functions methods
  async getDifferentialTopNFunctionsTable() {
    return this.page.getByTestId('differentialTopnFunctionsTable');
  }

  async getDifferentialTopNFunctionsRow(rowIndex: number) {
    return this.page.getByTestId(`differentialDataGridRow-${rowIndex}`);
  }

  // Settings methods
  async clickSettingsButton() {
    await this.page.getByTestId(APP_MENU_TEST_SUBJECTS.overflowButton).click();
    await this.page.getByTestId(getAppMenuItemTestSubj('settings')).click();
  }

  async getSettingsModal() {
    return this.page.getByTestId('profilingSettingsModal');
  }

  async updateCo2Settings(co2PerKWH: number, datacenterPUE: number, perCPUWatt: number) {
    await this.clickSettingsButton();

    // Update CO2 per KWH
    await this.co2PerKWHField.clear();
    await this.co2PerKWHField.fill(co2PerKWH.toString());

    // Update datacenter PUE
    await this.datacenterPUEField.clear();
    await this.datacenterPUEField.fill(datacenterPUE.toString());

    // Update per CPU watt
    await this.perCPUWattX86Field.clear();
    await this.perCPUWattX86Field.fill(perCPUWatt.toString());

    await this.saveChangesButton.click();
  }
}

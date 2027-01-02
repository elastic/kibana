/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Locator } from 'playwright-core';
import type { ScoutPage } from '..';
import { expect } from '..';

/**
 * Interactions with the data control editor flyout (create / edit a data control).
 * Consumed as `controls.editor`.
 */
export class ControlEditor {
  /** The editor flyout body (`control-editor-flyout`). */
  readonly flyout: Locator;
  private readonly saveButton: Locator;
  private readonly cancelButton: Locator;

  constructor(private readonly page: ScoutPage) {
    this.flyout = this.page.testSubj.locator('control-editor-flyout');
    this.saveButton = this.page.testSubj.locator('control-editor-save');
    this.cancelButton = this.page.testSubj.locator('control-editor-cancel');
  }

  /** Waits for the editor flyout to be visible. */
  async waitForOpen(): Promise<void> {
    await this.flyout.waitFor({ state: 'visible' });
  }

  /** Opens the data view picker popover and waits for its options to render. */
  async openDataViewPicker(): Promise<void> {
    await this.flyout.locator('[data-test-subj="open-data-view-picker"]').click();
    await this.page.testSubj.locator('data-view-picker-popover').waitFor({ state: 'visible' });
  }

  /** Selects a data view from an open data view picker popover. */
  async selectDataView(title: string): Promise<void> {
    const popover = this.page.testSubj.locator('data-view-picker-popover');
    await popover.locator(`[data-test-subj="data-view-picker-${title}"]`).click();
    await popover.waitFor({ state: 'hidden' });
  }

  /** Opens the field type filter popover and waits for the given type option to render. */
  async openFieldTypeFilter(type: string): Promise<void> {
    await this.flyout.locator('[data-test-subj="toggleFieldFilterButton"]').click();
    await this.page.testSubj.locator(`typeFilter-${type}`).waitFor({ state: 'visible' });
  }

  /** Selects a control type (e.g. `range_slider_control`) in the control type menu. */
  async selectControlType(type: string): Promise<void> {
    const typeButton = this.flyout.locator(`[data-test-subj="create__${type}"]`);
    await typeButton.click();
    await expect(typeButton).toHaveAttribute('aria-pressed', 'true');
  }

  /** Searches for a field in the field picker and selects it. */
  async selectField(fieldName: string): Promise<void> {
    await this.flyout.locator('[data-test-subj="field-search-input"]').fill(fieldName);
    await this.flyout.locator(`[data-test-subj="field-picker-select-${fieldName}"]`).click();
    await this.page.testSubj
      .locator('control-editor-custom-settings')
      .waitFor({ state: 'visible' });
  }

  /** Sets the title of the control. */
  async setTitle(title: string): Promise<void> {
    await this.flyout.locator('[data-test-subj="control-editor-title-input"]').fill(title);
  }

  /** Sets the step of a range slider control. Requires the range slider type to be selected. */
  async setRangeSliderStep(step: number): Promise<void> {
    await this.flyout
      .locator('[data-test-subj="rangeSliderControl__stepAdditionalSetting"]')
      .fill(String(step));
  }

  /**
   * Cancels the editor and confirms the discard prompt. The controls plugin always asks to
   * confirm once the editor has unsaved changes, which is the case after any of the select
   * helpers above have run.
   */
  async cancel(): Promise<void> {
    await this.cancelButton.click();
    await this.page.testSubj.locator('confirmModalConfirmButton').click();
    await this.flyout.waitFor({ state: 'hidden' });
  }

  /** Saves the control and waits for the flyout to close. */
  async save(): Promise<void> {
    await this.saveButton.click();
    await this.flyout.waitFor({ state: 'hidden' });
  }
}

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

const DISCARD_MODAL_POLL_TIMEOUT_MS = 1_000;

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

  /** Cancels the editor, confirming the discard modal when one is shown. */
  async cancel(): Promise<void> {
    await this.cancelButton.click();
    const discardButton = this.page.testSubj.locator('confirmModalConfirmButton');
    // The discard modal renders asynchronously, so keep checking for it until the flyout closes
    await expect(async () => {
      if (await discardButton.isVisible()) {
        await discardButton.click();
      }
      await expect(this.flyout).toBeHidden({ timeout: DISCARD_MODAL_POLL_TIMEOUT_MS });
    }).toPass();
  }

  /** Saves the control and waits for the flyout to close. */
  async save(): Promise<void> {
    await this.saveButton.click();
    await this.flyout.waitFor({ state: 'hidden' });
  }
}

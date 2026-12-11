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

/**
 * Interactions with the range slider control popover. Consumed as `controls.rangeSlider`.
 */
export class RangeSliderControl {
  /** Visible when the range slider popover is open. */
  readonly slider: Locator;

  constructor(private readonly page: ScoutPage) {
    this.slider = this.page.testSubj.locator('rangeSlider__slider');
  }

  /**
   * Opens the range slider popover for the given control. `EuiDualRange` only opens the popover
   * when one of the number inputs is clicked, so this clicks the lower bound input.
   */
  async openPopover(controlId: string): Promise<void> {
    await this.getLowerBoundInput(controlId).click();
    await this.slider.waitFor({ state: 'visible' });
  }

  /**
   * Locator for the lower bound input of the given control. Its `placeholder` is the lowest
   * available value and its `value` is the selected lower bound.
   */
  getLowerBoundInput(controlId: string): Locator {
    return this.page.testSubj.locator(
      `range-slider-control-${controlId} > rangeSlider__lowerBoundFieldNumber`
    );
  }

  /**
   * Locator for the upper bound input of the given control. Its `placeholder` is the highest
   * available value and its `value` is the selected upper bound.
   */
  getUpperBoundInput(controlId: string): Locator {
    return this.page.testSubj.locator(
      `range-slider-control-${controlId} > rangeSlider__upperBoundFieldNumber`
    );
  }

  /**
   * Selects a range by typing both bounds. Enter applies each bound without waiting for the
   * input debounce. Typing opens the popover; it is closed again before returning.
   */
  async setRange(controlId: string, lowerBound: string, upperBound: string): Promise<void> {
    const lowerBoundInput = this.getLowerBoundInput(controlId);
    await lowerBoundInput.fill(lowerBound);
    await lowerBoundInput.press('Enter');
    const upperBoundInput = this.getUpperBoundInput(controlId);
    await upperBoundInput.fill(upperBound);
    await upperBoundInput.press('Enter');
    await this.ensurePopoverIsClosed();
  }

  /** Closes the range slider popover if it is open. */
  async ensurePopoverIsClosed(): Promise<void> {
    if (await this.slider.isVisible()) {
      await this.page.keyboard.press('Escape');
      await this.slider.waitFor({ state: 'hidden' });
    }
  }
}

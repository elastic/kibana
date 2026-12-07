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
 * Interactions with the time slider control. Consumed as `controls.timeSlider`.
 *
 * A dashboard has at most one time slider, so the methods take no control id.
 */
export class TimeSliderControl {
  /** Visible when the time slider popover is open. */
  private readonly popover: Locator;
  private readonly popoverToggleButton: Locator;
  private readonly nextTimeSliceButton: Locator;

  constructor(private readonly page: ScoutPage) {
    this.popover = this.page.testSubj.locator('timeSlider-popoverContents');
    this.popoverToggleButton = this.page.testSubj.locator('timeSlider-popoverToggleButton');
    this.nextTimeSliceButton = this.page.testSubj.locator('timeSlider-nextTimeWindow');
  }

  /**
   * Moves the time slice one step forward. The next and previous buttons pause playback, which
   * always opens the popover, so this waits for it; close it with {@link closePopover} when it
   * covers what the test needs next.
   */
  async goToNextTimeSlice(): Promise<void> {
    await this.nextTimeSliceButton.click();
    await this.popover.waitFor({ state: 'visible' });
  }

  /** Closes the time slider popover if it is open. */
  async closePopover(): Promise<void> {
    if (await this.popover.isVisible()) {
      await this.popoverToggleButton.click();
      await this.popover.waitFor({ state: 'hidden' });
    }
  }
}

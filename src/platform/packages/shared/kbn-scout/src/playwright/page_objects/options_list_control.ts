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

// How long one attempt to open the popover waits before the click is repeated
const POPOVER_OPEN_ATTEMPT_TIMEOUT_MS = 3000;

interface OptionsListInteractionOptions {
  timeout?: number;
}

interface SelectOptionOptions extends OptionsListInteractionOptions {
  /**
   * When `true` (default), fills the search input before clicking the option so the list is
   * filtered to that option first. Pass `false` to click the option directly without filtering
   * (e.g. when the test needs to verify the full visible list before selecting).
   */
  search?: boolean;
}

const OPTION_SUBJ_PREFIX = 'optionsList-control-selection-';

/**
 * Interactions with the options-list control popover. Consumed as `controls.optionsList`.
 *
 * Readiness signal: `optionsList-control-available-options` — waits until suggestions have
 * loaded, not merely until the popover has mounted.
 *
 * Close mechanism: Escape key rather than re-clicking the toggle. Selecting an option
 * re-renders the control, so a click aimed at the toggle button can land on a detached node
 * and leave the popover open.
 */
export class OptionsListControl {
  /** Visible when the popover is open and options have loaded. */
  private readonly availableOptions: Locator;
  /**
   * Label of an open popover that tells how many options the field has in total, for example
   * `5 options`. Unlike the rendered list, it is not capped by the page size.
   */
  readonly cardinalityLabel: Locator;
  /** The popover panel, matched only once the focus trap around it is turned on. */
  private readonly openPopoverPanel: Locator;

  constructor(private readonly page: ScoutPage) {
    this.availableOptions = this.page.testSubj.locator('optionsList-control-available-options');
    this.openPopoverPanel = this.page
      .locator('[data-focus-lock-disabled="false"] > [role="dialog"]')
      .filter({ has: this.availableOptions });
    this.cardinalityLabel = this.page.testSubj.locator('optionsList-cardinality-label');
  }

  /**
   * Opens the options-list popover for the given control and waits for options to load.
   */
  async openPopover(controlId: string, options?: OptionsListInteractionOptions): Promise<void> {
    const control = this.page.testSubj.locator(`optionsList-control-${controlId}`);
    // A click on a control that is still re-rendering, for example right after the dashboard
    // changes were reset, is ignored. Click again only while the popover is not open, so that a
    // click that did register is never undone.
    await expect(async () => {
      if (!(await this.availableOptions.isVisible())) {
        await control.click();
      }
      await this.availableOptions.waitFor({
        state: 'visible',
        timeout: POPOVER_OPEN_ATTEMPT_TIMEOUT_MS,
      });
    }).toPass({ timeout: options?.timeout ?? 10000 });
  }

  /**
   * Closes the options-list popover if it is open and waits for it to disappear.
   */
  async ensurePopoverIsClosed(options?: OptionsListInteractionOptions): Promise<void> {
    if (await this.availableOptions.isVisible()) {
      // The popover handles Escape through its focus trap, which only turns on once the open
      // transition has finished; an Escape pressed before that is ignored
      await this.openPopoverPanel.waitFor({ state: 'visible' });
      await this.page.keyboard.press('Escape');
      await this.availableOptions.waitFor({ state: 'hidden', timeout: options?.timeout });
    }
  }

  /**
   * Fills the search input inside an open popover without selecting an option.
   * Useful when you want to assert the filtered list before committing to a selection.
   */
  async searchForOption(value: string): Promise<void> {
    await this.page.testSubj.locator('optionsList-control-search-input').fill(value);
  }

  /**
   * Selects an option from an already-open popover.
   *
   * By default (`search: true`) fills the search input first so the option is isolated before
   * clicking — a superset of clicking directly and safe for long lists. Pass
   * `{ search: false }` to click the option directly without filtering.
   */
  async selectOption(value: string, options?: SelectOptionOptions): Promise<void> {
    const { search = true, timeout } = options ?? {};
    if (search) {
      await this.page.testSubj.locator('optionsList-control-search-input').fill(value);
    }
    const option = this.page.testSubj.locator(`optionsList-control-selection-${value}`);
    const checkedBefore = await option.getAttribute('aria-checked', { timeout });
    // The list scrolls itself when the mouse is pressed on a row that is not at its top, which
    // moves another row under the pointer before the mouse is released. The click then lands on
    // the list instead of the row and is ignored, so click the row without using the pointer.
    await option.dispatchEvent('click', undefined, { timeout });
    // Return only once the row shows the change, so the next interaction sees the settled list
    await expect
      .poll(() => option.getAttribute('aria-checked'), { timeout })
      .not.toBe(checkedBefore);
  }

  /**
   * Returns the count of available options as reported by the `data-option-count` attribute
   * on the available-options container. Requires an open popover.
   */
  async getAvailableOptionsCount(): Promise<number> {
    return Number((await this.availableOptions.getAttribute('data-option-count')) ?? '0');
  }

  /**
   * Returns the suggestions of an open popover with their document counts, in display order.
   * The "Exists" option is left out. The list is virtualized, so the rows that are not rendered at
   * first are brought into view by moving through the options with the arrow keys.
   */
  async getAvailableOptions(): Promise<Record<string, number>> {
    const readRenderedOptions = () =>
      this.availableOptions.locator(`[data-test-subj^="${OPTION_SUBJ_PREFIX}"]`).evaluateAll(
        (rows, subjPrefix) =>
          rows.reduce<Record<string, number>>((options, row) => {
            const value = (row.getAttribute('data-test-subj') ?? '').slice(subjPrefix.length);
            if (value === 'exists') {
              return options;
            }
            const badge = row.querySelector('[data-test-subj="optionsList-document-count-badge"]');
            return { ...options, [value]: Number((badge?.textContent ?? '').replace(/\D/g, '')) };
          }, {}),
        OPTION_SUBJ_PREFIX
      );

    let options = await readRenderedOptions();
    // The list is not searchable, so it is focusable itself and handles the arrow keys. The search
    // input of the popover is not part of it. The invalid selections have a list of their own.
    await this.page.testSubj.locator('optionsList--scrollListener').getByRole('listbox').focus();
    // One more key press than there are options, in case the count leaves out the "Exists" option
    const keyPresses = (await this.getAvailableOptionsCount()) + 1;
    for (let press = 0; press < keyPresses; press++) {
      await this.page.keyboard.press('ArrowDown');
      options = { ...options, ...(await readRenderedOptions()) };
    }
    return options;
  }

  /**
   * Locator for the selected-options label of an options-list control, e.g. `AE` for a single
   * selection or `AE, CN` for multiple.
   */
  getSelectionsLocator(controlId: string): Locator {
    return this.page.testSubj
      .locator(`optionsList-control-${controlId}`)
      .getByTestId('optionsListSelections');
  }

  /**
   * Returns the selections label text for an options-list control. Falls back to the control
   * button's own inner text when no `optionsListSelections` element is present (e.g. when no
   * selection has been made and the control shows its placeholder).
   */
  async getSelectionsString(controlId: string): Promise<string> {
    const controlButton = this.page.testSubj.locator(`optionsList-control-${controlId}`);
    const selectionsEl = controlButton.getByTestId('optionsListSelections');
    const [selectionText = ''] = await selectionsEl.allInnerTexts();
    const buttonText = await controlButton.innerText();
    return (selectionText || buttonText).trim();
  }

  /**
   * Switches an open options-list popover to include or exclude its selections.
   */
  async setIncludeSelections(include: boolean): Promise<void> {
    await this.page.testSubj
      .locator(include ? 'optionsList__includeResults' : 'optionsList__excludeResults')
      .click();
  }

  /**
   * Switches an open options-list popover to exclude its selections.
   */
  async toggleExclude(): Promise<void> {
    await this.setIncludeSelections(false);
  }
}

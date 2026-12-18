/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutPage } from '..';
import { expect } from '..';
import { KibanaCodeEditorWrapper } from '../ui_components';

interface FilterCreationOptions {
  field: string;
  operator:
    | 'is'
    | 'is not'
    | 'is one of'
    | 'is not one of'
    | 'is between'
    | 'exists'
    | 'does not exist';
  value?: string | string[] | { from: string; to: string };
  /** Data view to create the filter for. Only needed when the filter editor shows a data view picker. */
  dataView?: string;
}

interface FilterFormOptions {
  field: string;
  operator: string;
  value?: string | string[] | { from: string; to: string };
}

interface FilterStateOptions {
  field: string;
  value?: string;
  enabled?: boolean;
  pinned?: boolean;
  negated?: boolean;
}

export class FilterBar {
  private readonly codeEditor: KibanaCodeEditorWrapper;

  constructor(private readonly page: ScoutPage) {
    this.codeEditor = new KibanaCodeEditorWrapper(page);
  }

  /**
   * Opens the filter editor and returns the visible field options (virtualized lists only mount
   * a subset), then closes the editor.
   */
  async getFilterEditorFields(): Promise<string[]> {
    await this.page.testSubj.click('addFilter');
    const fields = await this.page.components
      .comboBox('filterFieldSuggestionList')
      .getAllVisibleOptions();
    await this.page.testSubj.click('cancelSaveFilter');
    await expect(this.page.testSubj.locator('addFilterPopover')).toBeHidden();
    return fields;
  }

  /**
   * Opens the filter editor and returns the data views offered by its data view picker (only shown
   * when the dashboard uses multiple data views), then closes the editor.
   */
  async getFilterEditorDataViews(): Promise<string[]> {
    await this.page.testSubj.click('addFilter');
    const dataViews = await this.page.components
      .comboBox('filterIndexPatternsSelect')
      .getAllVisibleOptions();
    await this.page.testSubj.click('cancelSaveFilter');
    await expect(this.page.testSubj.locator('addFilterPopover')).toBeHidden();
    return dataViews;
  }

  /** Opens the filter editor and returns whether it offers a data view picker, then closes it. */
  async hasFilterEditorDataViewPicker(): Promise<boolean> {
    await this.page.testSubj.click('addFilter');
    await this.page.testSubj.locator('filterFieldSuggestionList').waitFor({ state: 'visible' });
    const hasPicker = await this.page.testSubj.locator('filterIndexPatternsSelect').isVisible();
    await this.page.testSubj.click('cancelSaveFilter');
    await expect(this.page.testSubj.locator('addFilterPopover')).toBeHidden();
    return hasPicker;
  }

  async addFilter(options: FilterCreationOptions) {
    const previousCount = await this.getFilterCount();
    await this.page.testSubj.click('addFilter');
    await this.page.testSubj.locator('addFilterPopover').waitFor({ state: 'visible' });
    if (options.dataView) {
      await this.page.components
        .comboBox('filterIndexPatternsSelect')
        .setSelectedOptions([options.dataView]);
    }
    // Prefer EUI comboBox helpers over typeWithDelay: under load the operator combo can be
    // "stable" while a character-by-character type still times out (overlay / remount race).
    await this.page.components
      .comboBox('filterFieldSuggestionList')
      .setSelectedOptions([options.field]);
    await expect(this.page.testSubj.locator('filterOperatorList')).not.toHaveClass(
      /euiComboBox-isDisabled/
    );
    await this.page.components
      .comboBox('filterOperatorList')
      .setSelectedOptions([options.operator]);
    await this.fillFilterValue(options.value);
    await this.page.testSubj.click('saveFilter');
    await expect(
      this.page.testSubj.locator('addFilterPopover'),
      'Filter popover should close after saving'
    ).toBeHidden();

    await expect
      .poll(() => this.getFilterCount(), { message: 'New filter badge should be displayed' })
      .toBeGreaterThan(previousCount);
  }

  async addDslFilter(value: string) {
    await this.page.testSubj.click('addFilter');
    await this.page.testSubj.click('editQueryDSL');
    await this.codeEditor.waitCodeEditorReady('addFilterPopover');
    await this.codeEditor.setCodeEditorValue(value);
    const saveButton = this.page.testSubj.locator('saveFilter');
    await saveButton.scrollIntoViewIfNeeded();
    await saveButton.click();
    await this.page.testSubj.locator('addFilterPopover').waitFor({ state: 'hidden' });
    await this.page.testSubj.locator('^filter-badge').waitFor({ state: 'visible' });
  }

  private async fillFilterValue(value: FilterCreationOptions['value']) {
    if (value === undefined) {
      return;
    }

    if (typeof value === 'object' && !Array.isArray(value)) {
      await this.page.testSubj.locator('range-start').fill(value.from);
      await this.page.testSubj.locator('range-end').fill(value.to);
      return;
    }

    const filterParamsInput = this.page.locator('[data-test-subj="filterParams"] input');
    await expect(filterParamsInput).not.toHaveAttribute('disabled');
    await expect(filterParamsInput).toBeEditable();

    for (const item of Array.isArray(value) ? value : [value]) {
      await filterParamsInput.fill(item);
      await filterParamsInput.press('Enter');
    }
  }

  async removeAllFilters() {
    while ((await this.getFilterCount()) > 0) {
      const [filter] = await this.page.testSubj.locator('~filter').all();
      await filter.click();
      await this.page.testSubj.click('deleteFilter');
    }
  }

  async removeFilter(field: string) {
    const filterBadge = this.page.testSubj.locator(`~filter & ~filter-key-${field}`);
    await filterBadge.click();
    await this.page.testSubj.click('deleteFilter');
  }

  async getFilterCount(): Promise<number> {
    return this.page.testSubj.locator('^filter-badge').count();
  }

  async hasFilter(options: FilterStateOptions) {
    const testSubjLocator = [
      '~filter',
      options.enabled !== undefined && `~filter-${options.enabled ? 'enabled' : 'disabled'}`,
      options.field && `~filter-key-${options.field}`,
      options.value && `~filter-value-${options.value}`,
      options.pinned !== undefined && `~filter-${options.pinned ? 'pinned' : 'unpinned'}`,
      options.negated !== undefined && (options.negated ? '~filter-negated' : ''),
    ]
      .filter(Boolean)
      .join(' & ');

    return this.page.testSubj.isVisible(testSubjLocator, { strict: true });
  }

  async toggleFilterEnabled(field: string) {
    await this.page.testSubj.click(`~filter & ~filter-key-${field}`);
    await this.page.testSubj.click('disableFilter');
  }

  async toggleFilterPinned(field: string) {
    await this.page.testSubj.click(`~filter & ~filter-key-${field}`);
    await this.page.testSubj.click('pinFilter');
  }

  async clickEditFilter(field: string, value: string) {
    await this.page.testSubj.click(`~filter & ~filter-key-${field} & ~filter-value-${value}`);
    await this.page.testSubj.click('editFilter');

    const filterEditor = this.page.getByRole('dialog').filter({ hasText: 'Edit filter' });
    await filterEditor.waitFor({ state: 'visible' });
    await filterEditor
      .locator('[data-test-subj~="filterParamsComboBox"]')
      .waitFor({ state: 'visible' });
  }

  async getFilterEditorSelectedPhrases(): Promise<string[]> {
    return this.page.components.comboBox('filterParamsComboBox').getSelectedOptions();
  }

  async closeFieldEditorModal() {
    const filterEditor = this.page.getByRole('dialog').filter({ hasText: 'Edit filter' });
    await filterEditor.waitFor({ state: 'visible' });
    await this.page.keyboard.press('Escape');
    await filterEditor.waitFor({ state: 'hidden' });
  }

  async toggleFilterNegated(field: string) {
    await this.page.testSubj.click(`~filter & ~filter-key-${field}`);
    await this.page.testSubj.click('negateFilter');
  }

  async hasFilterWithId(
    id: string,
    enabled = true,
    pinned = false,
    negated = false
  ): Promise<boolean> {
    const dataSubj = [
      '~filter',
      `~filter-${enabled ? 'enabled' : 'disabled'}`,
      `~filter-${pinned ? 'pinned' : 'unpinned'}`,
      negated ? '~filter-negated' : '',
      `~filter-id-${id}`,
    ]
      .filter(Boolean)
      .join(' & ');
    return this.page.testSubj.isVisible(dataSubj);
  }

  async clickEditFilterById(id: string) {
    await this.page.testSubj.click(`~filter & ~filter-id-${id}`);
    await this.page.testSubj.click('editFilter');
  }

  async getFilterEditorPreview(): Promise<string> {
    const preview = this.page.testSubj.locator('filter-preview');
    return preview.innerText();
  }

  async getFiltersLabel(): Promise<string[]> {
    const filters = this.page.testSubj.locator('~filter');
    return filters.evaluateAll((elements) =>
      elements.map((el) => (el as HTMLElement).innerText.trim())
    );
  }

  async addAndFilter(path: string) {
    const filterForm = this.page.testSubj.locator(`filter-${path}`);
    await filterForm.locator('[data-test-subj="add-and-filter"]').click();
  }

  async addOrFilter(path: string) {
    const filterForm = this.page.testSubj.locator(`filter-${path}`);
    await filterForm.locator('[data-test-subj="add-or-filter"]').click();
  }

  async openFilterBuilder() {
    await this.page.testSubj.click('addFilter');
    await this.page.testSubj.waitForSelector('addFilterPopover', { state: 'visible' });
  }

  async saveAndCloseFilterBuilder() {
    await this.page.testSubj.click('saveFilter');
    await this.page.testSubj.waitForSelector('addFilterPopover', { state: 'hidden' });
  }

  /**
   * Fill a filter form at a given path inside the filter builder.
   * Mirrors the FTR `filterBar.createFilter` / `pasteFilterData` for leaf filters.
   */
  async fillFilterForm(path: string, options: FilterFormOptions) {
    const form = this.page.locator(`[data-test-subj="filter-${path}"]`);
    await form.locator('[data-test-subj="filterFieldSuggestionList"] input').fill(options.field);
    await this.page.testSubj.click(`filterFieldOption-${options.field}`);

    await form.locator('[data-test-subj="filterOperatorList"] input').fill(options.operator);
    await this.page.testSubj.click(`filterOperatorOption-${options.operator}`);

    if (options.value === undefined) {
      return;
    }

    if (typeof options.value === 'object' && !Array.isArray(options.value)) {
      await form.locator('[data-test-subj="range-start"]').fill(options.value.from);
      await form.locator('[data-test-subj="range-end"]').fill(options.value.to);
    } else if (Array.isArray(options.value)) {
      const input = form.locator('[data-test-subj="filterParams"] input');
      for (const v of options.value) {
        await input.fill(v);
        await input.press('Enter');
      }
    } else {
      const input = form.locator('[data-test-subj="filterParams"] input');
      await input.fill(options.value);
      await input.press('Enter');
    }
  }
}

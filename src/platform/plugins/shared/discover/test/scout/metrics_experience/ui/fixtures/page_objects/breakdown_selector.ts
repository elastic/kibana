/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Locator, ScoutPage } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';

export interface BreakdownSelector {
  readonly toggleButton: Locator;
  readonly selectable: Locator;
  readonly getToggleWithSelection: (dimensionName: string) => Locator;
  readonly selectDimension: (dimensionName: string) => Promise<void>;
}

export function createBreakdownSelector(page: ScoutPage): BreakdownSelector {
  const button = page.testSubj.locator('metricsExperienceBreakdownSelectorButton');
  const selectableSubj = 'metricsExperienceBreakdownSelectorSelectable';
  const selectableObject = page.components.selectable(selectableSubj);
  const selectable = page.testSubj.locator(selectableSubj);

  return {
    toggleButton: button,
    selectable,
    getToggleWithSelection: (dimensionName: string) =>
      page.locator(
        `[data-test-subj="metricsExperienceBreakdownSelectorButton"][data-selected-value*="${dimensionName}"]`
      ),
    selectDimension: async (dimensionName: string) => {
      if (!(await selectable.isVisible())) {
        await button.click();
        await selectable.waitFor({ state: 'visible' });
      }
      await selectableObject.search(dimensionName);
      // The list is virtualised; clicking while EUI is still filtering misses the option.
      await expect(selectable).toHaveAttribute('data-search-term', dimensionName);
      // The dimension options carry a status badge (append) and are shown with
      // search highlighting, so select by the stable per-option data-test-subj
      // rather than a label match. The helper still owns the search box.
      await page.testSubj.click(`dimensionSelectorOption-${dimensionName}`);
      if (await selectable.isVisible()) {
        await button.click();
        await selectable.waitFor({ state: 'hidden' });
      }
      // The selection is committed after a 300ms debounce, which the popover no longer outlives
      await page.waitForTimeout(400);
    },
  };
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DebugState } from '@elastic/charts';
import type { ScoutPage } from '@kbn/scout';

/**
 * Makes `@elastic/charts` render its debug state, which has to be set before the page loads
 */
export const enableChartDebug = async (context: {
  addInitScript: (script: () => void) => Promise<{ dispose: () => Promise<void> }>;
}): Promise<void> => {
  await context.addInitScript(() => {
    (window as unknown as { _echDebugStateFlag?: boolean })._echDebugStateFlag = true;
  });
};

/**
 * Reads the labels of the slices of the pie chart from the `@elastic/charts` debug state.
 * Requires `enableChartDebug` to have run before the page loaded.
 */
export const getPieSliceLabels = async (page: ScoutPage): Promise<string[]> => {
  const status = page.testSubj
    .locator('partitionVisChart')
    .locator('.echChartStatus[data-ech-render-complete="true"]');
  await status.waitFor({ state: 'attached' });
  const debugState = JSON.parse(
    (await status.getAttribute('data-ech-debug-state')) ?? '{}'
  ) as DebugState;
  return (debugState.partition?.[0]?.partitions ?? []).map(({ name }) => String(name));
};

export const getPieSliceCount = async (page: ScoutPage): Promise<number> =>
  (await getPieSliceLabels(page)).length;

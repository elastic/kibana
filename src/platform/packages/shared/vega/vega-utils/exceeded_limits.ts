/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { VEGA_MAX_FILTERS, VEGA_MAX_SPEC_LENGTH } from '@kbn/vega-constants';
import type { VegaSpec } from '@kbn/vega-schemas';

/** A limit of what a `vega` panel or library item can store. */
export type VegaExceededLimit = 'specLength' | 'filterCount';

/** Returns the `vega` limits that spec text and a filter count exceed, where `toSpec` reads the text as it would be stored. */
export const getVegaExceededLimits = ({
  specText,
  toSpec,
  filterCount,
}: {
  specText: string;
  toSpec: (text: string) => VegaSpec;
  filterCount: number;
}): VegaExceededLimit[] => {
  const exceeded: VegaExceededLimit[] = [];
  // Only a long spec is parsed, to tell HJSON, which the limit applies to, from JSON.
  if (specText.length > VEGA_MAX_SPEC_LENGTH && toSpec(specText).format === 'hjson') {
    exceeded.push('specLength');
  }
  if (filterCount > VEGA_MAX_FILTERS) {
    exceeded.push('filterCount');
  }
  return exceeded;
};

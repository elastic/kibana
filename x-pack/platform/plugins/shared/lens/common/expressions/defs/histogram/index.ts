/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { type histogramTextBasedFn } from '../../impl/histogram/histogram_fn_textbased';
import type { HistogramTextBasedExpressionFunction } from './types';

export const getHistogramTextBased = (
  ...histogramFnParameters: Parameters<typeof histogramTextBasedFn>
): HistogramTextBasedExpressionFunction => ({
  name: 'lens_histogram_textbased',
  type: 'datatable',
  help: '',
  args: {},
  inputTypes: ['datatable'],
  async fn(...args) {
    /** Build optimization: prevent adding extra code into initial bundle **/
    const { histogramTextBasedFn } = await import('../../impl/async_fns');
    return histogramTextBasedFn(...histogramFnParameters)(...args);
  },
});

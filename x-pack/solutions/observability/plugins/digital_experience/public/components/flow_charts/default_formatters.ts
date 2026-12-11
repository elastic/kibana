/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ValueFormatters } from './types';

const numberFormat = new Intl.NumberFormat();

type Formatter<TValue> = (value: TValue) => string;

/** The formatters of a chart: the ones given, or plain locale formatting. */
export const withDefaultFormatters = ({
  formatValue,
  formatPercent,
}: ValueFormatters): { formatValue: Formatter<number>; formatPercent: Formatter<number> } => ({
  formatValue: formatValue ?? ((value) => numberFormat.format(value)),
  formatPercent:
    formatPercent ?? ((share) => `${(share * 100).toFixed(share >= 0.1 || share === 0 ? 0 : 1)}%`),
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql } from '@elastic/esql';
import type { ESQLAstExpression } from '@elastic/esql/types';
import type { HistogramInterval } from '../types/applications';

/** Above ES|QL's default of 1,000 rows, which a long range of daily buckets passes. */
export const MAX_SERIES_ROWS = 10_000;

const DURATION_UNITS: Readonly<Record<HistogramInterval['unit'], string>> = {
  s: 'second',
  d: 'day',
  w: 'week',
  M: 'month',
  y: 'year',
};

/**
 * A histogram interval as an ES|QL duration literal, e.g. `30 seconds` or `1 day`. Parsed, as a
 * string interpolated into a query is a quoted string, not a duration.
 */
export const toEsqlDuration = ({ value, unit }: HistogramInterval): ESQLAstExpression =>
  esql.exp(`${value} ${DURATION_UNITS[unit]}${value === 1 ? '' : 's'}`);

/** `part` over `total`, clamped to [0, 1] for `COUNT_DISTINCT` estimates; `null` without a total. */
export const shareOf = (total: number, part: number): number | null =>
  total > 0 ? Math.min(Math.max(0, part), total) / total : null;

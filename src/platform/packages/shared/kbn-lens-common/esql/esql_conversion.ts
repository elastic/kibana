/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IanaTimeZone } from '@kbn/es-date-rounding';
import type { DateRange, IndexPattern, OriginalColumn } from '../types';
import type { FormBasedLayer } from '../datasources/types';
import type { convertToAbsoluteDateRange } from './date_range';
import type { UiSettingsReader } from './operations/types';
import type { EsqlConversionFailureReason } from './to_esql_failure_reasons';

/**
 * Used for metrics and buckets ES|QL verification.
 */
export interface EsqlConversionResult {
  esql: string;
  /**
   * Name of the column this fragment produces in the ES|QL result table.
   * Two Lens columns that resolve to the same output name are the same ES|QL
   * column, so the fragment is only emitted once.
   */
  outputName: string;
}

export interface EsqlQueryFailure {
  success: false;
  reason: EsqlConversionFailureReason;
  operationType?: string;
}

export type EsqlConversion = EsqlConversionResult | EsqlQueryFailure;

/**
 * Optional mapping of column IDs to semantic role names.
 * Used to generate more meaningful ES|QL column names.
 * e.g., { 'col-123': 'max_value' } will generate
 * `EVAL static_max_value = 100` instead of `EVAL static_value = 100`.
 */
export interface ColumnRoles {
  [columnId: string]: string;
}

/** Read-only inputs shared by every conversion helper. */
export interface ConversionContext {
  layer: FormBasedLayer;
  indexPattern: IndexPattern;
  uiSettings: UiSettingsReader;
  dateRange: DateRange;
  absDateRange: ReturnType<typeof convertToAbsoluteDateRange>;
  timeZone: IanaTimeZone;
  autoMaxBuckets: number;
  hasDateHistogram: boolean;
}

/** Outputs filled in while converting columns. */
export interface ConversionState {
  esAggsIdMap: Record<string, OriginalColumn[]>;
  metricOutputNamesByColId: Map<string, string>;
  metricExpressionsByColId: Map<string, string>;
  resolvedBucketExprs: Map<number, string>;
  usedBucketAliases: Set<string>;
  bucketAliasesByExpression: Map<string, string>;
}

/**
 * Helper function to create a consistent failure result for ES|QL query generation.
 */
export function getEsqlQueryFailedResult(
  reason: EsqlConversionFailureReason,
  operationType?: string
): EsqlQueryFailure {
  return operationType ? { success: false, reason, operationType } : { success: false, reason };
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export type EsqlConversionDatasetId = 'ecommerce' | 'logs' | 'logsAtTimestamp';

export interface EsqlConversionDataset {
  readonly id: EsqlConversionDatasetId;
  readonly index: string;
  /** Undefined models a data view without a time field. */
  readonly timeField?: string;
  readonly fieldTypes: Readonly<Record<string, string>>;
}

export interface EsqlConversionColumn {
  readonly operationType: string;
  readonly label: string;
  readonly dataType: string;
  readonly isBucketed: boolean;
  readonly sourceField?: string;
  readonly timeShift?: string;
  readonly reducedTimeRange?: string;
  readonly filter?: { readonly language: string; readonly query: string };
  readonly customLabel?: boolean;
  readonly params?: Readonly<Record<string, unknown>>;
}

export interface EsqlConversionSuccess {
  readonly success: true;
  readonly esql: string;
  readonly columnNames: readonly string[];
  readonly expectedSourceIds: Readonly<Record<string, readonly string[]>>;
  readonly expectedFormats?: Readonly<Record<string, unknown>>;
  readonly expectedLabels?: Readonly<Record<string, readonly string[]>>;
  readonly expectedDropPartials?: Readonly<Record<string, boolean>>;
  /** EVAL-only queries preserve source columns in addition to generated columns. */
  readonly allowAdditionalColumns?: true;
  /** Column values the last result row must have when the query runs against Elasticsearch. */
  readonly expectedLastRow?: Readonly<Record<string, unknown>>;
  /**
   * Column values at least one result row must have. Use it with a query that includes empty
   * buckets to prove the value of an empty bucket (for example a Count of `0` or `null`); the
   * case's `dateRange` must reach past the data so that such buckets exist.
   */
  readonly expectedEmptyBucketRow?: Readonly<Record<string, unknown>>;
  /** Column values no result row may have, for example a `0` where DSL returns `null`. */
  readonly forbiddenRow?: Readonly<Record<string, unknown>>;
}

export interface EsqlConversionFailure {
  readonly success: false;
  readonly reason: string;
}

export type SuccessfulEsqlConversionCase = EsqlConversionCase & {
  readonly expected: EsqlConversionSuccess;
};

export type FailedEsqlConversionCase = EsqlConversionCase & {
  readonly expected: EsqlConversionFailure;
};

export interface EsqlConversionCase {
  readonly group: string;
  readonly dataset: EsqlConversionDataset;
  readonly description: string;
  readonly columns: Readonly<Record<string, EsqlConversionColumn>>;
  readonly columnOrder: readonly string[];
  readonly columnRoles?: Readonly<Record<string, string>>;
  /** Layer random sampling probability; omitted means 100%. */
  readonly sampling?: number;
  /**
   * Time range applied to the conversion and to the API request filter; defaults to
   * `ESQL_CONVERSION_DATE_RANGE`. Narrower ranges let a case prove the filter takes effect.
   */
  readonly dateRange?: { readonly fromDate: string; readonly toDate: string };
  /** Models a detached time picker; auto date histograms fall back to 1h. */
  readonly omitDateRange?: true;
  /** Synthetic unit-only case that cannot run against the pinned sample datasets. */
  readonly skipApiExecution?: true;
  readonly expected: EsqlConversionSuccess | EsqlConversionFailure;
}

export const isSuccessfulEsqlConversionCase = (
  conversionCase: EsqlConversionCase
): conversionCase is SuccessfulEsqlConversionCase => conversionCase.expected.success;

export const isFailedEsqlConversionCase = (
  conversionCase: EsqlConversionCase
): conversionCase is FailedEsqlConversionCase => !conversionCase.expected.success;

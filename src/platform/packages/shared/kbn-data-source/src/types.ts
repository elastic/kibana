/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DataViewBase, DataViewFieldBase } from '@kbn/es-query';
import type { FieldSpec } from '@kbn/data-views-plugin/common';
import type { SavedObjectReference } from '@kbn/core-saved-objects-common';
import type { KBN_FIELD_TYPES } from '@kbn/field-types';
import type { FieldFormat, FieldFormatsStartCommon } from '@kbn/field-formats-plugin/common';
import type { HttpStart } from '@kbn/core/public';
import type { FilterableSource } from './filterable_source';

export type DataSourceKind = 'index-pattern' | 'esql';

/**
 * Origin of a {@link Column}.
 *
 * - `index` — the column corresponds to a field in the underlying index, as
 *   reported by `_field_caps`.
 * - `esql-result` — the column was produced by ES|QL query execution and may
 *   not exist in the index (e.g. computed via `STATS`, `EVAL`).
 */
export type ColumnSource = 'index' | 'esql-result';

/**
 * Minimal column metadata that is the same shape regardless of how the
 * column was sourced.
 *
 * Intentionally excludes `searchable`, `aggregatable`, `runtimeField`,
 * `subType`, `fieldAttrs`, and other index-pattern-specific properties.
 * Consumers that need those should narrow to a specific implementation
 * of {@link DataSource} (e.g. `DataViewSource.getDataView()`).
 */
export interface Column {
  readonly name: string;
  readonly type: KBN_FIELD_TYPES;
  readonly esType?: string;
  readonly source: ColumnSource;
}

/**
 * What a formatter needs to know about a field. A `DataViewField`, a `FilterableField` of `source.fields` or
 * a {@link Column} fit as they are. A `Column` has one Elasticsearch type, `esType`, used when `esTypes` is
 * missing. `defaultFormatter` is the default of a mapped field, a data view honors it.
 */
export type FormatterField = DataViewFieldBase &
  Pick<FieldSpec, 'defaultFormatter'> &
  Pick<Column, 'esType'>;

/**
 * Extends {@link DataViewBase} so filter utilities in `@kbn/es-query` accept a `DataSource` directly.
 *
 * Design rules — load-bearing, do not violate:
 * 1. {@link Column} is the minimum union. Source-specific properties are accessed via type narrowing.
 * 2. {@link isTimeBased}: `EsqlSource` returns `!!timeFieldName` and must not introspect columns.
 *    `DataViewSource` delegates to `DataView.isTimeBased()`.
 * 3. {@link EsqlSource} must never call `_field_caps`.
 * 4. {@link serialize} returns identity only — columns are runtime, never persisted.
 */
export interface DataSourceBase extends DataViewBase {
  readonly kind: DataSourceKind;

  /** Narrowed from `DataViewBase`'s optional id. A `DataViewSource` around a data view with no id has `''`. */
  readonly id: string;

  /** Human-readable display name. For `EsqlSource`, defaults to `title`. */
  readonly name: string;

  /**
   * The data target. For `DataViewSource` this is the index pattern
   * (e.g. `logs-*`). For `EsqlSource` this is the FROM clause's target —
   * may be an index, pattern, view, alias, cross-cluster reference, or
   * external dataset.
   *
   * Inherited from {@link DataViewBase} as `title`.
   */
  readonly title: string;

  readonly timeFieldName: string | undefined;

  readonly references: SavedObjectReference[];

  getColumns(): readonly Column[];
  getColumn(name: string): Column | undefined;

  /**
   * The formatter of the values of a field. A `DataViewSource` answers with the field formats of its
   * `DataView`, and for a field it knows by name with that field's own metadata; an `EsqlSource` with the
   * default formatter of the type of the field.
   */
  getFormatter(field: FormatterField, fieldFormats: FieldFormatsStartCommon): FieldFormat;

  /**
   * Fields that filters and KQL can target. Same as {@link getColumns} for `DataViewSource`;
   * for `EsqlSource`, the fields of the FROM target rather than the query result columns,
   * resolved with `http`.
   */
  getFilterableFields(http?: HttpStart): Promise<readonly Column[]>;

  /**
   * What filtering (unified search, KQL, filter pills) needs from this source. For `DataViewSource` it
   * is the `DataView` itself. For `EsqlSource` it is a plain object with the dataset identity, with no
   * `DataView` and nothing registered anywhere. See {@link FilterableSource}.
   */
  toFilterableSource(http?: HttpStart): Promise<FilterableSource>;

  /**
   * True iff this source is time-based.
   *
   * `EsqlSource` uses only the configured `timeFieldName` — whether that field
   * appears in the current result columns is irrelevant.
   * `DataViewSource` delegates to `DataView.isTimeBased()`.
   */
  isTimeBased(): boolean;

  /** `EsqlSource` always returns `false`; `DataViewSource` returns `true` when the underlying `DataView` is a rollup index pattern. */
  isRollup(): boolean;

  /** `EsqlSource` always returns `false`; `DataViewSource` delegates to the underlying `DataView`. */
  isPersisted(): boolean;

  /** Identity-only serialization. Columns are never persisted. */
  serialize(): SerializedDataSource;
}

/**
 * Identity-only persisted form of a {@link DataSource}.
 *
 * Columns are intentionally absent — they are runtime state, re-derived on
 * load from the query result (ES|QL) or DataView refresh (DSL).
 */
export type SerializedDataSource =
  | {
      readonly kind: 'index-pattern';
      readonly id: string;
      readonly references: SavedObjectReference[];
    }
  | {
      readonly kind: 'esql';
      readonly id: string;
      readonly title: string;
      readonly timeFieldName?: string;
      readonly references: SavedObjectReference[];
    };

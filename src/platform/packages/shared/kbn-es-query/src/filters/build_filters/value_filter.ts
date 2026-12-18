/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DataViewBaseNoFields, DataViewFieldBase } from '../../es_query';
import type { Filter } from './types';
import { buildSimpleExistFilter } from './exists_filter';
import { buildPhraseFilter, type PhraseFilterValue } from './phrase_filter';
import { buildPhrasesFilter } from './phrases_filter';

/** A value of a column: one, several for a multivalued column, or none. */
export type ColumnValue = PhraseFilterValue | PhraseFilterValue[] | null | undefined;

/**
 * The filter that keeps a value of a column: "is" for one value, "is one of" for several and "does
 * not exist" for none. `dataView` is only the identity that the filter carries in `meta.index`.
 */
export const buildValueFilter = (
  field: DataViewFieldBase,
  value: ColumnValue,
  dataView: DataViewBaseNoFields
): Filter => {
  // Only null and undefined mean "no value": a literal "__missing__" string is a real value.
  if (value == null) {
    const existsFilter = buildSimpleExistFilter(field.name, dataView.id ?? '');
    existsFilter.meta.negate = true;
    return existsFilter;
  }
  // match_phrase is a term query on a field that is not text, so the type of the field does not matter.
  return Array.isArray(value)
    ? buildPhrasesFilter(field, value, dataView)
    : buildPhraseFilter(field, value, dataView);
};

/** The filter of a value of a column that an ES|QL query computes, which ES|QL queries apply at their end. */
export const buildEsqlFilter = (
  column: DataViewFieldBase,
  value: ColumnValue,
  dataset: DataViewBaseNoFields
): Filter => {
  const filter = buildValueFilter(column, value, dataset);
  return { ...filter, meta: { ...filter.meta, kind: 'esql' } };
};

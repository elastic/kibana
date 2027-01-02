/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { generateFilters, mapAndFlattenFilters, type FilterManager } from '@kbn/data-plugin/public';
import {
  buildEsqlFilter,
  getConvertedValueForField,
  type DataViewFieldBase,
  type Filter,
} from '@kbn/es-query';
import type { FilterableField, FilterableSource } from '@kbn/data-source';
import { buildRenameSourceFieldMap, getQuerySummary, resolveSourceField } from '@kbn/esql-utils';
import { esFieldTypeToKibanaFieldType } from '@kbn/field-types';
import { ON_APPLY_FILTER } from '@kbn/ui-actions-plugin/common/trigger_ids';
import type { FilterInteraction } from '@kbn/custom-content-renderer';
import type { InteractionHost } from './run_interaction';

// What a number looks like once Liquid has printed it: `1e-7` and `1e+21` as well as `12.5`.
const PLAIN_NUMBER = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;

/** A column that a query returned, with the dataset of the query and what the column is there. */
interface ResolvedColumn {
  type: string;
  source: FilterableSource;
  /** True for a field of the data, under its own name or renamed; false for a computed column. */
  isSourceFieldFilterable: boolean;
  sourceField: string;
}

/** The filters that a click on a column asks for, or none when they cannot be built. */
export const buildInteractionFilters = (
  interaction: FilterInteraction,
  querySources: ReadonlyMap<string, FilterableSource>,
  filterManager: FilterManager
): Filter[] => {
  const columns = interaction.columns.flatMap(({ query, type }): ResolvedColumn[] => {
    const source = querySources.get(query);
    if (!source) return [];
    const resolved = resolveSourceField(
      interaction.field,
      getQuerySummary(query),
      buildRenameSourceFieldMap(query)
    );
    return [{ type, source, ...resolved }];
  });
  // The click does not say which query it came from. A query that returns the column as a field
  // comes first, since a field's filter applies to the whole dashboard. Otherwise the queries keep
  // their order (the sort is stable) and the first that can take the value wins: `status` can be a
  // number in one query and a keyword in another.
  columns.sort((a, b) => Number(b.isSourceFieldFilterable) - Number(a.isSourceFieldFilterable));
  for (const column of columns) {
    const filters = buildColumnFilters(interaction, column, filterManager);
    if (filters.length > 0) return filters;
  }
  return [];
};

const buildColumnFilters = (
  { field, value, negate }: FilterInteraction,
  { type, source, isSourceFieldFilterable, sourceField }: ResolvedColumn,
  filterManager: FilterManager
): Filter[] => {
  // A field of the data, under its own name or renamed by the query, is filtered as Discover does
  // (`generateFilters`, which reuses a filter that is already on the dashboard).
  if (isSourceFieldFilterable) {
    const dataField = source.getFieldByName(sourceField);
    const filterValue =
      dataField && isFilterable(dataField) ? toFieldValue(dataField, value) : undefined;
    return dataField && filterValue !== undefined
      ? generateFilters(filterManager, dataField, filterValue, negate ? '-' : '+', source)
      : [];
  }

  // A column that the query computes holds its own values, even under the name of a field, so its
  // filter is an ES|QL pill, which `appendEsqlFiltersToESQLQuery` adds to the queries that compute it.
  const column = { name: field, type: esFieldTypeToKibanaFieldType(type) };
  const columnValue = toFieldValue(column, value);
  if (columnValue === undefined) return [];
  const filter = buildEsqlFilter(column, columnValue, source);
  // A pill already on the dashboard for this value is replaced, not doubled: the filter manager keeps
  // the newest of two filters that differ only in `negate` or `disabled`.
  // Mapped as Lens maps its ES|QL filters, since the queries find one by its `key`.
  return mapAndFlattenFilters([{ ...filter, meta: { ...filter.meta, negate } }]);
};

/** A plain field of the data that the query can filter on, not a scripted one. */
const isFilterable = ({ filterable, scripted }: FilterableField): boolean =>
  filterable === true && !scripted;

/** `Number()` alone would turn " " into 0 and "0x10" into 16, so the text must look like a number. */
const isPlainNumber = (value: string): boolean =>
  PLAIN_NUMBER.test(value) && Number.isFinite(Number(value));

/**
 * The text as the field or column holds it, converted as `buildPhraseFilter` does (`"5"` to 5,
 * `"true"` to true), so `generateFilters` can find a filter that is already there with `===`, and an
 * ES|QL filter compares a number with a number. Undefined when the text is not a value of that type.
 */
const toFieldValue = (
  field: DataViewFieldBase,
  value: string
): string | number | boolean | undefined => {
  if (field.type === 'number' && !isPlainNumber(value)) return undefined;
  try {
    return getConvertedValueForField(field, value);
  } catch {
    // The text is neither `true` nor `false`, for a boolean field.
    return undefined;
  }
};

/** Applies the filters through the platform trigger, so the dashboard decides what happens to them. */
export const applyFilterInteraction = async (
  interaction: FilterInteraction,
  { querySources, filterManager, uiActions, embeddable }: InteractionHost
): Promise<void> => {
  const filters = buildInteractionFilters(interaction, querySources ?? new Map(), filterManager);
  if (filters.length === 0) return;
  await uiActions.executeTriggerActions(ON_APPLY_FILTER, { filters, embeddable });
};

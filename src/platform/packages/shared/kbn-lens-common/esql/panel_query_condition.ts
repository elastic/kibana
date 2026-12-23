/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isEsqlFilter, isQueryStringFilter, type Filter, type Query } from '@kbn/es-query';
import { convertFiltersToESQLExpression, convertQueryToESQLExpression } from '@kbn/esql-utils';

import type { IndexPattern } from '../types';
import type { EsqlConversionFailureReason } from './to_esql_failure_reasons';
import { getFilterFieldNames } from './get_filter_field_names';
import { isDataViewOnlyField, queryUsesDataViewOnlyField } from './query_uses_data_view_only_field';

export type PanelConditionFailureReason = Extract<
  EsqlConversionFailureReason,
  | 'panel_query_not_convertible'
  | 'panel_query_data_view_only_field_not_supported'
  | 'panel_filter_not_convertible'
  | 'panel_filter_data_view_only_field_not_supported'
  | 'panel_filter_field_not_found'
>;

type PanelQueryConditionResult =
  | { success: true; condition?: string }
  | { success: false; reason: PanelConditionFailureReason };

const isBlank = (panelQuery: Query): boolean =>
  typeof panelQuery.query === 'string' ? !panelQuery.query.trim() : !panelQuery.query;

const getQueryCondition = (
  panelQuery: Query | undefined,
  indexPattern: IndexPattern
): PanelQueryConditionResult => {
  if (!panelQuery || isBlank(panelQuery)) {
    return { success: true };
  }

  const condition = convertQueryToESQLExpression(panelQuery);
  if (!condition) {
    return { success: false, reason: 'panel_query_not_convertible' };
  }
  if (queryUsesDataViewOnlyField(panelQuery, indexPattern)) {
    return { success: false, reason: 'panel_query_data_view_only_field_not_supported' };
  }

  return { success: true, condition };
};

/** QSTR() runs against the index mappings, like the panel query, so its fields are checked the same way. */
const queryStringUsesDataViewOnlyField = (filter: Filter, indexPattern: IndexPattern): boolean =>
  isQueryStringFilter(filter) &&
  queryUsesDataViewOnlyField(
    { query: filter.query?.query_string?.query ?? '', language: 'lucene' },
    indexPattern
  );

/**
 * The fields of the full data view. Lens's own data view only lists the fields that it can aggregate,
 * so it misses `text` fields such as `machine.os`, which the pill editor and DSL still use.
 */
export interface PanelFilterDataViewFields {
  getByName: (fieldName: string) => { esTypes?: string[] } | undefined;
}

/** Disabled pills never applied, and DSL charts ignore ES|QL pills, so neither changes the data. */
export const getActivePanelFilters = (panelFilters: Filter[] | undefined): Filter[] =>
  (panelFilters ?? []).filter((filter) => !filter.meta?.disabled && !isEsqlFilter(filter));

const getFiltersCondition = (
  panelFilters: Filter[] | undefined,
  indexPattern: IndexPattern,
  dataViewFields: PanelFilterDataViewFields | undefined
): PanelQueryConditionResult => {
  // Without the full data view, only the fields that Lens lists are known
  const getField = (fieldName: string) =>
    dataViewFields ? dataViewFields.getByName(fieldName) : indexPattern.getFieldByName(fieldName);

  const activeFilters = getActivePanelFilters(panelFilters);
  if (activeFilters.length === 0) {
    return { success: true };
  }

  const fieldNames = activeFilters.flatMap(getFilterFieldNames);
  if (
    fieldNames.some((fieldName) => isDataViewOnlyField(indexPattern, fieldName)) ||
    activeFilters.some((filter) => queryStringUsesDataViewOnlyField(filter, indexPattern))
  ) {
    return { success: false, reason: 'panel_filter_data_view_only_field_not_supported' };
  }
  // ES|QL fails on an unknown column, where DSL only matched nothing
  if (fieldNames.some((fieldName) => !getField(fieldName))) {
    return { success: false, reason: 'panel_filter_field_not_found' };
  }

  const { esqlExpression, untranslatableFilters } = convertFiltersToESQLExpression(activeFilters, {
    isTextField: (fieldName) => Boolean(getField(fieldName)?.esTypes?.includes('text')),
  });
  if (untranslatableFilters.length > 0) {
    return { success: false, reason: 'panel_filter_not_convertible' };
  }

  return esqlExpression ? { success: true, condition: esqlExpression } : { success: true };
};

/**
 * Converts the chart-scoped KQL/Lucene query and filter pills to one ES|QL `WHERE` condition.
 * Without a query or active pills it succeeds without a condition; anything that cannot be
 * converted fails, so conversion blocks instead of silently changing results.
 */
export const getPanelQueryCondition = ({
  panelQuery,
  panelFilters,
  indexPattern,
  dataViewFields,
  ignoreGlobalFilters,
}: {
  panelQuery: Query | undefined;
  panelFilters?: Filter[];
  indexPattern: IndexPattern;
  /** The full data view's fields, which the pills need to tell text fields apart and to find fields. */
  dataViewFields?: PanelFilterDataViewFields;
  /** A layer that ignores global filters never applied the panel query or pills. */
  ignoreGlobalFilters?: boolean;
}): PanelQueryConditionResult => {
  if (ignoreGlobalFilters) {
    return { success: true };
  }

  const queryResult = getQueryCondition(panelQuery, indexPattern);
  if (!queryResult.success) {
    return queryResult;
  }
  const filtersResult = getFiltersCondition(panelFilters, indexPattern, dataViewFields);
  if (!filtersResult.success) {
    return filtersResult;
  }

  const conditions = [queryResult.condition, filtersResult.condition].filter(
    (condition): condition is string => Boolean(condition)
  );
  return {
    success: true,
    condition:
      conditions.length > 1
        ? conditions.map((condition) => `(${condition})`).join(' AND ')
        : conditions[0],
  };
};

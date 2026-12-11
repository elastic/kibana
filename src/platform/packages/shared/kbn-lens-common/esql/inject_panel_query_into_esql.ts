/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getFilterField, isCombinedFilter, type Filter, type Query } from '@kbn/es-query';
import {
  convertFiltersToESQLExpression,
  convertQueryToESQLExpression,
  injectWhereClauseAfterSourceCommand,
} from '@kbn/esql-utils';

import type { IndexPattern } from '../types';
import { isDataViewOnlyField, queryUsesDataViewOnlyField } from './query_uses_data_view_only_field';

export type PanelQueryInjectionFailureReason =
  | 'query_not_convertible'
  | 'filters_not_convertible'
  | 'filters_data_view_only_field_not_supported'
  | 'data_view_only_field_not_supported';

export type InjectPanelQueryIntoEsqlResult =
  | { success: true; esql: string }
  | { success: false; reason: PanelQueryInjectionFailureReason };

const getFilterFields = (filter: Filter): string[] => {
  if (isCombinedFilter(filter)) {
    return filter.meta.params.flatMap(getFilterFields);
  }
  const field = getFilterField(filter);
  return field ? [field] : [];
};

const filtersUseDataViewOnlyField = (filters: Filter[], indexPattern: IndexPattern): boolean =>
  filters.some(
    (filter) =>
      !filter.meta?.disabled &&
      getFilterFields(filter).some((fieldName) => isDataViewOnlyField(indexPattern, fieldName))
  );

/** True when the chart-scoped query has a non-empty body to inline. */
export const hasNonEmptyPanelQuery = (panelQuery: Query | undefined): boolean => {
  if (!panelQuery?.query) {
    return false;
  }
  return typeof panelQuery.query === 'string' ? panelQuery.query.trim().length > 0 : true;
};

const normalizePanelQuery = (panelQuery: Query | undefined): Query | undefined => {
  if (!panelQuery) {
    return undefined;
  }
  if (typeof panelQuery.query !== 'string') {
    return panelQuery;
  }
  const trimmed = panelQuery.query.trim();
  if (!trimmed) {
    return undefined;
  }
  return trimmed === panelQuery.query ? panelQuery : { ...panelQuery, query: trimmed };
};

/**
 * Inlines a chart-scoped KQL/Lucene query and/or filter pills as a `WHERE` after the
 * source command. Empty inputs are a no-op; anything non-empty that cannot be inlined
 * fails so conversion can block instead of silently changing results. Disabled and
 * match-all filters are skipped by the translator and never block.
 */
export const injectPanelQueryIntoEsql = ({
  esql,
  panelQuery,
  filters = [],
  indexPattern,
}: {
  esql: string;
  panelQuery: Query | undefined;
  filters?: Filter[];
  indexPattern: IndexPattern;
}): InjectPanelQueryIntoEsqlResult => {
  const normalizedQuery = normalizePanelQuery(panelQuery);
  const expressions: string[] = [];

  if (normalizedQuery) {
    const condition = convertQueryToESQLExpression(normalizedQuery);
    if (!condition) {
      return { success: false, reason: 'query_not_convertible' };
    }
    if (queryUsesDataViewOnlyField(normalizedQuery, indexPattern)) {
      return { success: false, reason: 'data_view_only_field_not_supported' };
    }
    expressions.push(condition);
  }

  const { esqlExpression: filtersExpression, untranslatableFilters } =
    convertFiltersToESQLExpression(filters);
  if (untranslatableFilters.length > 0) {
    return { success: false, reason: 'filters_not_convertible' };
  }
  if (filtersUseDataViewOnlyField(filters, indexPattern)) {
    return { success: false, reason: 'filters_data_view_only_field_not_supported' };
  }
  if (filtersExpression) {
    expressions.push(filtersExpression);
  }

  if (expressions.length === 0) {
    return { success: true, esql };
  }

  return {
    success: true,
    esql: injectWhereClauseAfterSourceCommand(esql, expressions.join(' AND ')),
  };
};

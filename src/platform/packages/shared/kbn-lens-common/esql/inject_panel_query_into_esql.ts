/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Filter, Query } from '@kbn/es-query';
import {
  convertFiltersToESQLExpression,
  convertQueryToESQLExpression,
  injectWhereClauseAfterSourceCommand,
} from '@kbn/esql-utils';

import type { IndexPattern } from '../types';
import { queryUsesDataViewOnlyField } from './query_uses_data_view_only_field';

export type PanelQueryInjectionFailureReason =
  | 'query_not_convertible'
  | 'filters_not_convertible'
  | 'data_view_only_field_not_supported';

export type InjectPanelQueryIntoEsqlResult =
  | { success: true; esql: string; untranslatableFilters: Filter[] }
  | { success: false; reason: PanelQueryInjectionFailureReason };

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
 * Inlines chart-scoped KQL/Lucene (`panelQuery`) and/or filter pills into an ES|QL string
 * as a `WHERE` immediately after the source command. Empty inputs are a no-op.
 * Non-empty queries that cannot be expressed in ES|QL, or that reference data-view-only
 * fields, fail so conversion can be blocked instead of silently changing results.
 * Filters that cannot be translated also fail: retaining them would leave criteria
 * applying invisibly alongside the ES|QL, with no surface to view or remove them.
 * Disabled and match-all filters are skipped by the translator and never block.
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
  if (filtersExpression) {
    expressions.push(filtersExpression);
  }

  if (expressions.length === 0) {
    return { success: true, esql, untranslatableFilters };
  }

  return {
    success: true,
    esql: injectWhereClauseAfterSourceCommand(esql, expressions.join(' AND ')),
    untranslatableFilters,
  };
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Query } from '@kbn/es-query';
import { convertQueryToESQLExpression, injectWhereClauseAfterSourceCommand } from '@kbn/esql-utils';

import type { IndexPattern } from '../types';
import { queryUsesDataViewOnlyField } from './query_uses_data_view_only_field';

export type PanelQueryInjectionFailureReason =
  | 'query_not_convertible'
  | 'data_view_only_field_not_supported';

export type InjectPanelQueryIntoEsqlResult =
  | { success: true; esql: string }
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
 * Inlines a chart-scoped KQL/Lucene query as a `WHERE` after the source command.
 * An empty query is a no-op; a non-empty one that cannot be inlined fails so
 * conversion can block instead of silently changing results.
 */
export const injectPanelQueryIntoEsql = ({
  esql,
  panelQuery,
  indexPattern,
}: {
  esql: string;
  panelQuery: Query | undefined;
  indexPattern: IndexPattern;
}): InjectPanelQueryIntoEsqlResult => {
  const normalizedQuery = normalizePanelQuery(panelQuery);
  if (!normalizedQuery) {
    return { success: true, esql };
  }

  const condition = convertQueryToESQLExpression(normalizedQuery);
  if (!condition) {
    return { success: false, reason: 'query_not_convertible' };
  }
  if (queryUsesDataViewOnlyField(normalizedQuery, indexPattern)) {
    return { success: false, reason: 'data_view_only_field_not_supported' };
  }

  return { success: true, esql: injectWhereClauseAfterSourceCommand(esql, condition) };
};

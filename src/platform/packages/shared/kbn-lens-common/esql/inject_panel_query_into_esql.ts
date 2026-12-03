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
  | { ok: true; esql: string }
  | { ok: false; reason: PanelQueryInjectionFailureReason };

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
 * Inlines a chart-scoped KQL/Lucene panel query into an ES|QL string as
 * `WHERE KQL("""…""")` / `WHERE QSTR("""…""")` immediately after the source command.
 * Empty queries are a no-op. Non-empty queries that cannot be expressed in ES|QL, or that
 * reference data-view-only fields, fail so conversion can be blocked instead of silently
 * changing results.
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
    return { ok: true, esql };
  }

  const condition = convertQueryToESQLExpression(normalizedQuery);
  if (!condition) {
    return { ok: false, reason: 'query_not_convertible' };
  }
  if (queryUsesDataViewOnlyField(normalizedQuery, indexPattern)) {
    return { ok: false, reason: 'data_view_only_field_not_supported' };
  }

  return {
    ok: true,
    esql: injectWhereClauseAfterSourceCommand(esql, condition),
  };
};

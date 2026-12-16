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
import type { EsqlConversionFailureReason } from './to_esql_failure_reasons';
import { queryUsesDataViewOnlyField } from './query_uses_data_view_only_field';

export type InjectPanelQueryIntoEsqlResult =
  | { success: true; esql: string }
  | {
      success: false;
      reason: Extract<
        EsqlConversionFailureReason,
        'panel_query_not_convertible' | 'panel_query_data_view_only_field_not_supported'
      >;
    };

const isBlank = (panelQuery: Query | undefined): boolean =>
  typeof panelQuery?.query === 'string' ? !panelQuery.query.trim() : !panelQuery?.query;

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
  if (isBlank(panelQuery)) {
    return { success: true, esql };
  }

  const condition = convertQueryToESQLExpression(panelQuery);
  if (!condition) {
    return { success: false, reason: 'panel_query_not_convertible' };
  }
  if (queryUsesDataViewOnlyField(panelQuery, indexPattern)) {
    return { success: false, reason: 'panel_query_data_view_only_field_not_supported' };
  }

  return { success: true, esql: injectWhereClauseAfterSourceCommand(esql, condition) };
};

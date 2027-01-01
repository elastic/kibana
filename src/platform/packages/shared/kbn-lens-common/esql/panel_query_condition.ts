/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Query } from '@kbn/es-query';
import { convertQueryToESQLExpression } from '@kbn/esql-utils';

import type { IndexPattern } from '../types';
import type { EsqlConversionFailureReason } from './to_esql_failure_reasons';
import { queryUsesDataViewOnlyField } from './query_uses_data_view_only_field';

type PanelQueryConditionResult =
  | { success: true; condition?: string }
  | { success: false; reason: EsqlConversionFailureReason };

const isBlank = (panelQuery: Query): boolean =>
  typeof panelQuery.query === 'string' ? !panelQuery.query.trim() : !panelQuery.query;

/**
 * Converts a chart-scoped KQL/Lucene query to an ES|QL `WHERE` condition. An empty query
 * succeeds without a condition; a query that cannot be converted fails so conversion
 * blocks instead of silently changing results.
 */
export const getPanelQueryCondition = ({
  panelQuery,
  indexPattern,
  ignoreGlobalFilters,
}: {
  panelQuery: Query | undefined;
  indexPattern: IndexPattern;
  /** A layer that ignores global filters never applied the panel query. */
  ignoreGlobalFilters?: boolean;
}): PanelQueryConditionResult => {
  if (ignoreGlobalFilters || !panelQuery || isBlank(panelQuery)) {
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

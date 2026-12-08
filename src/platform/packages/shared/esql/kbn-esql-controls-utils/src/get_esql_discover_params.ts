/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AggregateQuery, Filter, Query } from '@kbn/es-query';
import { isOfQueryType } from '@kbn/es-query';
import {
  convertFiltersToESQLExpression,
  convertQueryToESQLExpression,
  injectWhereClauseAfterSourceCommand,
} from '@kbn/esql-utils';
import { apiIsPresentationContainer } from '@kbn/presentation-publishing';
import { getEsqlControls } from './get_esql_controls';

/** The query and controls to open a panel's ES|QL in Discover, with the KQL bar and the filters ES|QL can express as a WHERE. */
export const getEsqlDiscoverParams = ({
  esql,
  query,
  filters = [],
  parentApi,
}: {
  esql: string;
  query?: Query | AggregateQuery;
  filters?: Filter[];
  parentApi?: unknown;
}): { query: AggregateQuery; esqlControls?: ReturnType<typeof getEsqlControls> } => {
  const expressions = [
    isOfQueryType(query) ? convertQueryToESQLExpression(query) : '',
    filters.length ? convertFiltersToESQLExpression(filters).esqlExpression : '',
  ].filter((expression) => expression.length > 0);
  const discoverQuery = {
    esql: expressions.length
      ? injectWhereClauseAfterSourceCommand(esql, expressions.join(' AND '))
      : esql,
  };
  const esqlControls = apiIsPresentationContainer(parentApi)
    ? getEsqlControls(parentApi, discoverQuery)
    : undefined;

  return {
    query: discoverQuery,
    ...(esqlControls && Object.keys(esqlControls).length > 0 ? { esqlControls } : {}),
  };
};

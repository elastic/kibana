/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isEsqlFilter, type Filter } from '@kbn/es-query';
import { convertEsqlFiltersToESQLExpression } from '../convert_filters_to_esql';
import { getComputedColumnsInOutput } from '../get_query_summary';
import { injectWhereClauseBeforeTrailingSortAndLimit } from '../inject_where_after_source';

/** Adds the ES|QL filters on the columns that the query outputs as a WHERE at its end, before a trailing SORT and LIMIT. */
export const appendEsqlFiltersToESQLQuery = async (
  query: string,
  filters: Filter[]
): Promise<string> => {
  const esqlFilters = filters.filter(isEsqlFilter);
  if (!esqlFilters.length) return query;

  const columns = await getComputedColumnsInOutput(query);
  const expression = convertEsqlFiltersToESQLExpression(
    esqlFilters.filter(({ meta }) => meta.key && columns.has(meta.key))
  );

  return injectWhereClauseBeforeTrailingSortAndLimit(query, expression);
};

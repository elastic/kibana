/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import { buildEsQuery, getKqlFieldNamesFromExpression } from '@kbn/es-query';
import { fetchDataViewBase } from '@kbn/alerts-as-data-utils';
import type { DataViewFieldCache, FieldCapsClient } from '@kbn/alerts-as-data-utils';
import type { AlertsFilter } from '../../../common';

const QUERY_STRING = 'query_string';

export interface GetTypedAlertsFilterDslParams {
  query: NonNullable<AlertsFilter['query']>;
  index: string;
  esClient: FieldCapsClient;
  cache: DataViewFieldCache;
}

/** Tells whether a stored query holds a wildcard value that was converted without knowing the type of its field. */
export const hasUntypedWildcard = (dsl: string): boolean => {
  // Most stored queries have no query_string clause, so they are not parsed here at all.
  if (!dsl.includes(QUERY_STRING)) {
    return false;
  }

  const stack: QueryDslQueryContainer[] = [JSON.parse(dsl)];
  while (stack.length > 0) {
    const current = stack.pop();
    if (Array.isArray(current)) {
      for (const child of current) {
        stack.push(child);
      }
    } else if (typeof current === 'object' && current !== null) {
      for (const [key, value] of Object.entries(current)) {
        if (key === QUERY_STRING && typeof value?.query === 'string' && value.query.includes('*')) {
          return true;
        }
        stack.push(value);
      }
    }
  }
  return false;
};

/**
 * Converts the KQL of an alerts filter again, with the field types of the alerts index, when the stored query was converted without them.
 * Returns undefined when the stored query can be used as it is.
 */
export const getTypedAlertsFilterDsl = async ({
  query: { kql, filters, dsl },
  index,
  esClient,
  cache,
}: GetTypedAlertsFilterDslParams): Promise<string | undefined> => {
  if (!kql || !dsl || !hasUntypedWildcard(dsl)) {
    return undefined;
  }

  const dataView = await fetchDataViewBase({
    esClient,
    index,
    fieldNames: getKqlFieldNamesFromExpression(kql),
    cache,
  });
  // Without a field type the conversion gives the stored query again.
  if (!dataView || dataView.fields.length === 0) {
    return undefined;
  }

  // The stored query proves that the KQL was accepted when the rule was saved, so leading wildcards are not rejected here.
  const kqlQuery = buildEsQuery(dataView, [{ query: kql, language: 'kuery' }], [], {
    allowLeadingWildcards: true,
  });
  // The filters already are Elasticsearch queries, so they are converted as they were when the rule was saved.
  const filtersQuery = buildEsQuery(undefined, [], filters ?? []);

  return JSON.stringify({
    bool: {
      must: [...kqlQuery.bool.must, ...filtersQuery.bool.must],
      filter: [...kqlQuery.bool.filter, ...filtersQuery.bool.filter],
      should: [...kqlQuery.bool.should, ...filtersQuery.bool.should],
      must_not: [...kqlQuery.bool.must_not, ...filtersQuery.bool.must_not],
    },
  });
};

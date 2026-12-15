/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { estypes } from '@elastic/elasticsearch';

// Search options which do not use the request's query, so could return
// results from jobs which have not been checked for access.
const UNSCOPED_SEARCH_OPTIONS = [
  'suggest',
  'retriever',
  'knn',
  'rank',
  'sub_searches',
  'pit',
] as const;

const isObject = (value: unknown): value is object =>
  typeof value === 'object' && value !== null && Array.isArray(value) === false;

/**
 * Moves the contents of a legacy request body to the top level of the request,
 * so there is a single query to restrict.
 */
const flattenLegacyBody = (searchParams: estypes.SearchRequest): estypes.SearchRequest => {
  const { body, ...searchParamsWithoutBody } = searchParams;
  if (body === undefined) {
    return searchParams;
  }
  if (isObject(body) === false) {
    throw Boom.badRequest('Invalid search request body');
  }
  const { query: bodyQuery, ...bodyWithoutQuery } = body;
  const query: estypes.QueryDslQueryContainer | undefined =
    bodyQuery ?? searchParamsWithoutBody.query;
  return {
    ...searchParamsWithoutBody,
    ...bodyWithoutQuery,
    ...(query !== undefined ? { query } : {}),
  };
};

const containsGlobalAggregation = (aggs: unknown): boolean => {
  if (isObject(aggs) === false) {
    return false;
  }
  return Object.values(aggs).some((agg) => {
    if (isObject(agg) === false) {
      return false;
    }
    if ('global' in agg) {
      return true;
    }
    const { aggs: subAggs, aggregations: subAggregations } = agg as Record<string, unknown>;
    return containsGlobalAggregation(subAggs) || containsGlobalAggregation(subAggregations);
  });
};

const validateSearchOptions = (searchParams: estypes.SearchRequest): void => {
  const unscopedOptions = UNSCOPED_SEARCH_OPTIONS.filter((option) => option in searchParams);
  if (unscopedOptions.length > 0) {
    throw Boom.badRequest(`Unsupported search options: ${unscopedOptions.join(', ')}`);
  }

  const { aggs, aggregations } = searchParams;
  if (containsGlobalAggregation(aggs) || containsGlobalAggregation(aggregations)) {
    throw Boom.badRequest('Global aggregations are not supported');
  }
};

/**
 * Restricts an anomaly results search to the supplied job IDs, so an empty list matches no
 * documents. Throws a bad request error for search options which are not restricted by the query.
 */
export const scopeAnomalySearchToJobIds = (
  searchParams: estypes.SearchRequest,
  jobIds: string[]
): estypes.SearchRequest => {
  if (isObject(searchParams) === false) {
    throw Boom.badRequest('Invalid search request');
  }

  const flattenedSearchParams = flattenLegacyBody(searchParams);
  validateSearchOptions(flattenedSearchParams);

  const { query } = flattenedSearchParams;
  return {
    ...flattenedSearchParams,
    query: {
      bool: {
        filter: [{ terms: { job_id: jobIds } }],
        ...(query !== undefined ? { must: [query] } : {}),
      },
    },
  };
};

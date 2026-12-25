/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { SearchRequest, SearchResponse } from '@elastic/elasticsearch/lib/api/types';

import type { OptionsListRequestBody, OptionsListSuccessResponse } from '../types';
import { getValidationAggregationBuilder } from './options_list_validation_queries';
import { getSuggestionAggregationBuilder } from './suggestion_queries';

const validationBuilder = getValidationAggregationBuilder();

/**
 * SearchInterceptor returns this when a timed-out or cancelled async search cannot be read back.
 * It has no aggregations and `timed_out: false`, so it must not look like a real empty result.
 */
const isSearchInterceptorFallback = (response: SearchResponse): boolean =>
  response.aggregations == null && 'columns' in response && 'values' in response;

/** Builds the suggestions and validation query and pairs it with the matching response parser. */
export const buildOptionsListDslSearch = (
  request: OptionsListRequestBody,
  { timeout, terminateAfter }: { timeout: number; terminateAfter: number }
): {
  body: Pick<SearchRequest, 'size' | 'query' | 'aggs' | 'timeout' | 'terminate_after'>;
  parse: (response: SearchResponse) => OptionsListSuccessResponse;
} => {
  const { ignoreValidations, runPastTimeout } = request;
  const suggestions = getSuggestionAggregationBuilder(request);
  const validation = ignoreValidations ? undefined : validationBuilder;

  const filters = request.filters ?? [];
  const searchFilter = suggestions.buildSearchFilter?.(request) as SearchRequest['query'];
  const suggestionAggs = suggestions.buildAggregation(request) as SearchRequest['aggs'];
  const validationAggs = validation?.buildAggregation(request) as SearchRequest['aggs'];

  const body = {
    size: 0,
    query: { bool: { filter: searchFilter ? [...filters, searchFilter] : filters } },
    aggs: { ...suggestionAggs, ...validationAggs },
    ...(!runPastTimeout && { timeout: `${timeout}ms`, terminate_after: terminateAfter }),
  };

  const parse = (response: SearchResponse): OptionsListSuccessResponse => ({
    ...suggestions.parse(response, request),
    invalidSelections: validation?.parse(response, request) ?? [],
    isPartial:
      Boolean(response.terminated_early || response.timed_out) ||
      isSearchInterceptorFallback(response),
  });

  return { body, parse };
};

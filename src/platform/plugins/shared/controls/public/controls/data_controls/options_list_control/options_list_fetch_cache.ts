/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { LRUCache } from 'lru-cache';
import hash from 'object-hash';

import dateMath from '@kbn/datemath';

import type { KibanaExecutionContext } from '@kbn/core/public';
import type { TimeRange } from '@kbn/es-query';
import type { IBaseSearchOptions } from '@kbn/search-types';

import type {
  OptionsListDSLFetchBody,
  OptionsListESQLFetchBody,
  OptionsListFailureResponse,
  OptionsListResponse,
  OptionsListSuccessResponse,
  OptionsListUnifiedFetchBody,
} from '../../../../common/options_list/types';
import {
  esqlColumnValuesToOptionsListResponse,
  getESQLSingleColumnValues,
} from '../../../../common/options_list';
import { buildOptionsListDslSearch } from '../../../../common/options_list/dsl/build_options_list_dsl_search';
import { autocompleteSettings, dataService } from '../../../services/kibana_services';
import { getControlsTimezone } from '../../utils';
import { MIN_OPTIONS_LIST_REQUEST_SIZE } from './constants';

const REQUEST_CACHE_SIZE = 50; // only store a max of 50 responses
const REQUEST_CACHE_TTL = 1000 * 60; // time to live = 1 minute

const optionsListResponseWasFailure = (
  response: OptionsListResponse
): response is OptionsListFailureResponse => {
  return (response as OptionsListFailureResponse).error !== undefined;
};

const fetchDslSuggestions = async (
  request: OptionsListDSLFetchBody,
  options: IBaseSearchOptions
): Promise<OptionsListResponse> => {
  const { index, runtimeFieldMap, projectRouting } = request;
  const { body, parse } = buildOptionsListDslSearch(request, autocompleteSettings);
  const { rawResponse } = await dataService.search.dsl(
    {
      ...body,
      index,
      runtimeMappings: runtimeFieldMap,
      projectRouting,
      // The ese strategy defaults this to true. Options list only needs the aggregations.
      trackTotalHits: false,
    },
    options
  );

  return parse(rawResponse);
};

const fetchEsqlSuggestions = async (
  request: OptionsListESQLFetchBody,
  { abortSignal, sessionId, executionContext }: IBaseSearchOptions
): Promise<OptionsListResponse> => {
  const { esql, timeRange, filter, esqlVariables, projectRouting } = request;
  const result = await getESQLSingleColumnValues({
    query: esql,
    search: dataService.search,
    signal: abortSignal,
    timeRange,
    filter,
    esqlVariables: esqlVariables ?? [],
    timezone: getControlsTimezone(),
    projectRouting,
    sessionId,
    executionContext,
  });

  if (!getESQLSingleColumnValues.isSuccess(result)) {
    return { error: result.errors[0] };
  }

  return esqlColumnValuesToOptionsListResponse(result, request);
};

export class OptionsListFetchCache {
  private cache: LRUCache<string, OptionsListSuccessResponse>;

  constructor() {
    this.cache = new LRUCache<string, OptionsListSuccessResponse>({
      max: REQUEST_CACHE_SIZE,
      ttl: REQUEST_CACHE_TTL,
    });
  }

  private getRequestHash = (request: OptionsListUnifiedFetchBody, sessionId?: string) => {
    // round timeRange to the minute to avoid cache misses
    const roundedTimeRange = (timeRange?: TimeRange) =>
      timeRange
        ? JSON.stringify({
            from: dateMath.parse(timeRange.from)!.startOf('minute').toISOString(),
            to: dateMath.parse(timeRange.to)!.endOf('minute').toISOString(),
          })
        : [];

    if (request.kind === 'dsl') {
      const {
        index,
        size,
        sort,
        filters,
        searchString,
        runPastTimeout,
        selectedOptions,
        searchTechnique,
        ignoreValidations,
        fieldName,
        projectRouting,
      } = request;

      return hash({
        kind: request.kind,
        sessionId,
        index,
        selectedOptions,
        filters,
        sort,
        searchTechnique,
        ignoreValidations,
        runPastTimeout,
        searchString: searchString ?? '',
        fieldName,
        size,
        projectRouting,
      });
    }

    const {
      esql,
      timeRange,
      searchString,
      esqlVariables,
      filter,
      sort,
      ignoreValidations,
      selectedOptions,
      searchTechnique,
      projectRouting,
    } = request;

    return hash({
      kind: request.kind,
      esql,
      timeRange: roundedTimeRange(timeRange),
      searchString,
      searchTechnique,
      sort,
      esqlVariables,
      filter,
      ignoreValidations,
      selectedOptions: ignoreValidations ? undefined : selectedOptions,
      projectRouting,
    });
  };

  public async runFetchRequest(
    request: OptionsListUnifiedFetchBody,
    abortSignal: AbortSignal,
    executionContext?: KibanaExecutionContext,
    searchSessionId?: string
  ): Promise<OptionsListResponse> {
    const sessionId = getSearchSessionId(request, searchSessionId);
    const requestHash = this.getRequestHash(request, sessionId);

    if (!request.isReload && this.cache.has(requestHash)) {
      return Promise.resolve(this.cache.get(requestHash)!);
    }

    const options = { abortSignal, sessionId, executionContext };
    const result =
      request.kind === 'esql'
        ? await fetchEsqlSuggestions(request, options)
        : await fetchDslSuggestions(request, options);

    if (
      optionsListResponseWasFailure(result) ||
      (result.isPartial && result.suggestions.length === 0)
    ) {
      return result;
    }

    this.cache.set(requestHash, result);

    return result;
  }

  public clearCache = () => {
    this.cache.clear();
  };
}

const getSearchSessionId = (request: OptionsListUnifiedFetchBody, sessionId?: string) => {
  if (request.kind === 'esql') {
    return sessionId;
  }

  if (request.searchString || request.size !== MIN_OPTIONS_LIST_REQUEST_SIZE) {
    return;
  }

  // TODO: Remove this check once background searches saved before the DSL migration expire.
  // They didn't save DSL options, so restoring them would trigger a misleading "still running" warning.
  if (dataService.search.session.getSearchOptions(sessionId)?.isRestore) {
    return;
  }

  return sessionId;
};

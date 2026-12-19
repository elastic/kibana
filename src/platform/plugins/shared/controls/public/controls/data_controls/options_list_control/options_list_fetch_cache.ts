/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { LRUCache } from 'lru-cache';

import dateMath from '@kbn/datemath';
import { stableStringify } from '@kbn/std';

import type { KibanaExecutionContext } from '@kbn/core/public';
import type { TimeRange } from '@kbn/es-query';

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
import { coreServices, dataService } from '../../../services/kibana_services';
import { getControlsTimezone } from '../../utils';

const REQUEST_CACHE_SIZE = 50; // only store a max of 50 responses
const REQUEST_CACHE_TTL = 1000 * 60; // time to live = 1 minute

const optionsListResponseWasFailure = (
  response: OptionsListResponse
): response is OptionsListFailureResponse => {
  return (response as OptionsListFailureResponse).error !== undefined;
};

const fetchDslSuggestions = (
  request: OptionsListDSLFetchBody,
  { signal, executionContext }: { signal: AbortSignal; executionContext?: KibanaExecutionContext }
): Promise<OptionsListResponse> =>
  coreServices.http.fetch<OptionsListResponse>('/internal/controls/optionsList/fetch', {
    version: '1',
    body: JSON.stringify(request),
    signal,
    context: executionContext,
    method: 'POST',
  });

const fetchEsqlSuggestions = async (
  request: OptionsListESQLFetchBody,
  {
    signal,
    sessionId,
    executionContext,
  }: { signal: AbortSignal; sessionId?: string; executionContext?: KibanaExecutionContext }
): Promise<OptionsListResponse> => {
  const { esql, timeRange, filter, esqlVariables, projectRouting } = request;
  const result = await getESQLSingleColumnValues({
    query: esql,
    search: dataService.search,
    signal,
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

  private getRequestKey = (request: OptionsListUnifiedFetchBody) => {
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

      return stableStringify({
        kind: request.kind,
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

    return stableStringify({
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
    const requestKey = this.getRequestKey(request);
    if (!request.isReload && this.cache.has(requestKey)) {
      return Promise.resolve(this.cache.get(requestKey)!);
    }

    const result =
      request.kind === 'esql'
        ? await fetchEsqlSuggestions(request, {
            signal: abortSignal,
            sessionId: searchSessionId,
            executionContext,
          })
        : await fetchDslSuggestions(request, { signal: abortSignal, executionContext });

    if (!optionsListResponseWasFailure(result)) {
      this.cache.set(requestKey, result);
    }
    return result;
  }

  public clearCache = () => {
    this.cache.clear();
  };
}

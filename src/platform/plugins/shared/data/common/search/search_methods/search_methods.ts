/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Observable } from 'rxjs';
import { catchError, defer, lastValueFrom, switchMap, takeWhile, tap, throwError } from 'rxjs';
import { castArray } from 'lodash';
import { v4 as uuidv4 } from 'uuid';
import { buildEsQuery, isOfQueryType, type EsQueryConfig } from '@kbn/es-query';
import {
  appendEsqlFiltersToESQLQuery,
  fixESQLQueryWithVariables,
  getEsqlInspectorStats,
  getNamedParams,
} from '@kbn/esql-utils';
import type {
  ISearchMethods,
  IDslSearchParams,
  IDslSearchOptions,
  IDslSearchResult,
  IDslPaginatedSearchParams,
  IDslUntrackedPaginatedSearchParams,
  IDslPaginatedSearchOptions,
  IDslPaginatedSearchResult,
  IDslPagination,
  IEsqlSearchParams,
  IEsqlSearchOptions,
  IEsqlSearchResult,
  IEqlSearchParams,
  IEqlSearchOptions,
  IEqlSearchResult,
  ISqlSearchParams,
  ISqlSearchOptions,
  ISqlSearchResult,
  IBaseSearchOptions,
  ISearchOptions,
  IEsSearchRequest,
  IKibanaSearchRequest,
  ISearchGeneric,
  KibanaQueryContext,
} from '@kbn/search-types';
import type { ESQLSearchParams } from '@kbn/es-types';
import type {
  ENHANCED_ES_SEARCH_STRATEGY,
  ESQL_ASYNC_SEARCH_STRATEGY,
  EQL_SEARCH_STRATEGY,
  SQL_SEARCH_STRATEGY,
  ESQL_STREAM_SEARCH_STRATEGY,
} from '..';
import { getTime } from '../../query';
import type { EsqlStreamEvent } from '../strategies/esql_search/stream_types';
import {
  mapEsqlResponseToDatatable,
  formatAndRethrowEsqlError,
  getInspectorErrorJson,
} from './datatable_mapper';
import {
  getDslRequestInspectorStats,
  getDslResponseInspectorStats,
  getSqlInspectorStats,
} from './inspector_stats';

export interface SearchMethodsServiceDependencies {
  /**
   * Resolves the query config from advanced settings, used to apply a search context
   */
  getEsQueryConfig: () => Promise<EsQueryConfig>;
  /**
   * Resolves the `preference` request param from the `courier:setRequestPreference` and
   * `courier:customRequestPreference` advanced settings. Omit where those settings don't apply.
   */
  getRequestPreference?: () => string | undefined;
  /**
   * Resolves the project routing a request is actually sent with, given the caller's override.
   * Used to log the effective routing to Inspector. Omit where cross-project search doesn't apply.
   */
  getProjectRouting?: (
    override: IEsqlSearchParams['projectRouting']
  ) => IEsqlSearchParams['projectRouting'];
  /**
   * Runs a request through the `esql_stream` strategy. Only available in the browser.
   */
  searchStream?: (
    request: IKibanaSearchRequest,
    options: ISearchOptions
  ) => Observable<EsqlStreamEvent>;
}

/**
 * SearchMethodsService provides strategy-specific search methods with type-safe
 * parameters, invisible polling, and built-in pagination support.
 *
 * This is a common abstraction that works on both client and server by accepting
 * a generic search function that converts Observable-based searches to Promise-based
 * searches and adds pagination helpers for DSL searches using search_after.
 */
export class SearchMethodsService implements ISearchMethods {
  constructor(
    private readonly search: ISearchGeneric,
    private readonly deps: SearchMethodsServiceDependencies
  ) {}

  /**
   * Execute an ES|QL search through the streaming API: emits the columns, the batches of rows
   * and the footer as they arrive. An error in the footer, or a stream cut before it, errors the
   * observable. Unsubscribing, or aborting `options.abortSignal`, cancels the query.
   */
  esqlStream(params: IEsqlSearchParams, options?: IEsqlSearchOptions): Observable<EsqlStreamEvent> {
    const { searchStream } = this.deps;
    if (!searchStream) {
      return throwError(() => new Error('ES|QL streaming is not available in this environment'));
    }

    return defer(async (): Promise<IKibanaSearchRequest<ESQLSearchParams>> => {
      // Continuing a stream reads what is stored: the query and its context are not sent again
      if (params.streamId) {
        return {
          id: params.streamId,
          params: { query: params.query, max_rows: params.maxRows, offset: params.offset },
        };
      }
      const esqlParams = await this.applyEsqlSearchContext(params);
      return this.buildEsqlRequest(esqlParams);
    }).pipe(
      switchMap((request) => {
        const searchOptions = this.mapEsqlOptions(
          options,
          params,
          'esql_stream' as typeof ESQL_STREAM_SEARCH_STRATEGY
        );

        // A request that was aborted while its context was being resolved must not log a stale entry.
        const requestId = uuidv4();
        const requestResponder = options?.abortSignal?.aborted
          ? undefined
          : options?.inspector?.adapter.start(options.inspector.title, {
              description: options.inspector.description,
              id: requestId,
            });

        const projectRouting = this.deps.getProjectRouting
          ? this.deps.getProjectRouting(params.projectRouting)
          : params.projectRouting;
        requestResponder?.json({
          ...((request.params ?? {}) as Record<string, unknown>),
          ...(params.approximation !== undefined && { approximation: params.approximation }),
          ...(projectRouting !== undefined && { project_routing: projectRouting }),
        });

        // Rows are not kept: Inspector only gets the columns and the footer, so a large result is
        // not held a second time.
        let columns: unknown;
        return searchStream(request, searchOptions).pipe(
          tap((event) => {
            if (event.type === 'columns') columns = event.columns;
            if (event.type === 'footer') {
              const { type, ...footer } = event;
              requestResponder?.ok({ json: { rawResponse: { columns, ...footer } } });
            }
          }),
          catchError((error) => {
            if (options?.abortSignal?.aborted) {
              if (requestResponder) options.inspector?.adapter.resetRequest(requestId);
            } else {
              requestResponder?.error({ json: getInspectorErrorJson(error) });
            }
            return throwError(() => error);
          })
        );
      })
    );
  }

  /**
   * Execute an ES|QL search
   */
  async esql(params: IEsqlSearchParams, options?: IEsqlSearchOptions): Promise<IEsqlSearchResult> {
    const esqlParams = await this.applyEsqlSearchContext(params);
    const request = this.buildEsqlRequest(esqlParams);
    const searchOptions = this.mapEsqlOptions(
      options,
      params,
      'esql_async' as typeof ESQL_ASYNC_SEARCH_STRATEGY
    );

    // A request that was aborted while its context was being resolved (e.g. superseded by a newer one,
    // which already reset the adapter) must not log a stale entry.
    const requestId = uuidv4();
    const requestResponder = options?.abortSignal?.aborted
      ? undefined
      : options?.inspector?.adapter.start(options.inspector.title, {
          description: options.inspector.description,
          id: requestId,
        });

    // A request that failed because it was aborted on purpose (e.g. superseded, or ended along with
    // a sibling) is not worth showing in Inspector, so its entry is removed rather than left PENDING.
    const dropEntryIfAborted = (): boolean => {
      if (!options?.abortSignal?.aborted) return false;
      if (requestResponder) options?.inspector?.adapter.resetRequest(requestId);
      return true;
    };

    // The search interceptor falls back to the default routing when the caller gives none, so
    // log the routing the request is sent with rather than only the caller's override. When a
    // resolver is configured, an undefined result means no routing is sent (for example, the
    // browser drops it when cross-project search is unavailable), so the caller's value is only
    // used when there is no resolver, as on the server.
    const projectRouting = this.deps.getProjectRouting
      ? this.deps.getProjectRouting(params.projectRouting)
      : params.projectRouting;
    requestResponder?.json({
      ...((request.params ?? {}) as Record<string, unknown>),
      ...(params.approximation !== undefined && { approximation: params.approximation }),
      ...(projectRouting !== undefined && { project_routing: projectRouting }),
    });

    try {
      const response = await this.executeSearch(request, searchOptions);

      // `rawResponse.values` is always an array from here on. Elasticsearch can answer 200 with an
      // `{ error }` body that has no `values`, but the search interceptor rejects any body with an
      // `error` key (as an error carrying `attributes`) before it resolves, so such a body lands in
      // the catch below and never reaches the stats or the normalization.

      // An all-empty `values` (e.g. every column dropped) is reported as no rows
      const rawResponse: IEsqlSearchResult['rawResponse'] = response.rawResponse.values?.every(
        (row: unknown) => Array.isArray(row) && row.length === 0
      )
        ? { ...response.rawResponse, values: [] }
        : response.rawResponse;

      // A response that resolves after an abort is a partial result the user asked for (cancel),
      // and callers read its warnings and cluster details from this entry, so it is always logged.
      // Stats use the normalized rows so Inspector agrees with what the caller receives
      requestResponder?.stats(getEsqlInspectorStats(rawResponse));
      requestResponder?.ok({
        json: { rawResponse: response.rawResponse },
        isCached: response.isCached,
        requestParams: response.requestParams,
      });

      const datatable = options?.includeDataTable
        ? mapEsqlResponseToDatatable(rawResponse, {
            query: params.query,
            timeRange: params.kibanaQueryContext?.timeRange,
            esqlVariables: params.kibanaQueryContext?.esqlVariables,
            warning: response.warning,
          })
        : undefined;

      return {
        rawResponse,
        warning: response.warning,
        datatable,
      };
    } catch (error) {
      if (!dropEntryIfAborted()) {
        requestResponder?.error({
          json: getInspectorErrorJson(error),
        });
      }
      return formatAndRethrowEsqlError(error);
    }
  }

  /**
   * Execute a DSL (Elasticsearch Query DSL) search
   */
  async dsl(params: IDslSearchParams, options?: IDslSearchOptions): Promise<IDslSearchResult> {
    const dslParams = params.kibanaQueryContext
      ? await this.applyDslKibanaQueryContext(params)
      : params;
    const request = this.buildDslRequest(dslParams, options);
    const searchOptions = this.mapDslOptions(options, params);

    const response = await this.executeDslSearch(
      request,
      searchOptions,
      params,
      options?.inspector
    );

    return {
      rawResponse: response.rawResponse,
    };
  }

  /**
   * Execute a paginated DSL (Elasticsearch Query DSL) search with pagination helpers.
   * Total hits are counted by default; pass `trackTotalHits: false` to skip counting, in which
   * case `hasNextPage` must be given the total by the caller.
   */
  dslPaginated(
    params: IDslPaginatedSearchParams,
    options?: IDslPaginatedSearchOptions
  ): Promise<IDslPaginatedSearchResult>;
  dslPaginated(
    params: IDslUntrackedPaginatedSearchParams,
    options?: IDslPaginatedSearchOptions
  ): Promise<IDslPaginatedSearchResult<true>>;
  async dslPaginated(
    params: IDslPaginatedSearchParams | IDslUntrackedPaginatedSearchParams,
    options?: IDslPaginatedSearchOptions
  ): Promise<IDslPaginatedSearchResult<boolean>> {
    // Apply the context once so every page reuses the merged query
    const contextParams = params.kibanaQueryContext
      ? await this.applyDslKibanaQueryContext(params)
      : params;
    const paginatedParams = { ...contextParams, trackTotalHits: params.trackTotalHits ?? true };
    const request = this.buildDslRequest(paginatedParams, options);
    const response = await this.executeDslSearch(
      request,
      this.mapDslOptions(options, paginatedParams),
      paginatedParams,
      options?.inspector,
      // The first page is the request users inspect, so it shows the session it belongs to
      options?.sessionId
    );

    return {
      rawResponse: response.rawResponse,
      pagination: this.buildDslPagination(response.rawResponse, paginatedParams, options),
    };
  }

  /**
   * Execute an EQL (Event Query Language) search
   */
  async eql(params: IEqlSearchParams, options?: IEqlSearchOptions): Promise<IEqlSearchResult> {
    const request = this.buildEqlRequest(params, options);
    const searchOptions = this.mapEqlOptions(options, 'eql' as typeof EQL_SEARCH_STRATEGY);

    const requestResponder = options?.inspector?.adapter.start(options.inspector.title, {
      description: options.inspector.description,
    });

    requestResponder?.json((request.params?.body ?? {}) as Record<string, unknown>);
    if (options?.inspector?.getRequestStats) {
      requestResponder?.stats(options.inspector.getRequestStats());
    }

    try {
      const response = await this.executeSearch(request, searchOptions);

      requestResponder?.ok({
        json: { rawResponse: response.rawResponse },
        isCached: response.isCached,
        requestParams: response.requestParams,
      });

      return {
        rawResponse: response.rawResponse,
      };
    } catch (error) {
      requestResponder?.error({
        json: getInspectorErrorJson(error),
      });
      throw error;
    }
  }

  /**
   * Execute a SQL search
   */
  async sql(params: ISqlSearchParams, options?: ISqlSearchOptions): Promise<ISqlSearchResult> {
    const request = this.buildSqlRequest(params, options);
    const searchOptions = this.mapSqlOptions(options, 'sql' as typeof SQL_SEARCH_STRATEGY);

    const requestResponder = options?.inspector?.adapter.start(options.inspector.title, {
      description: options.inspector.description,
    });

    requestResponder?.json((request.params?.body ?? {}) as Record<string, unknown>);
    if (options?.inspector?.getRequestStats) {
      requestResponder?.stats(options.inspector.getRequestStats());
    }

    try {
      const response = await this.executeSearch(request, searchOptions);

      requestResponder?.stats(getSqlInspectorStats(response.rawResponse, response.took));
      requestResponder?.ok({
        json: { rawResponse: response.rawResponse },
        isCached: response.isCached,
        requestParams: response.requestParams,
      });

      return {
        rawResponse: response.rawResponse,
        took: response.took,
      };
    } catch (error) {
      requestResponder?.error({
        json: getInspectorErrorJson(error),
      });
      throw error;
    }
  }

  // ============================================================================
  // Private Helper Methods
  // ============================================================================

  /**
   * Execute a search request using the search function and convert Observable to Promise
   */
  private async executeSearch<T extends IKibanaSearchRequest>(
    request: T,
    options: ISearchOptions
  ): Promise<any> {
    const response$ = this.search(request, options);
    return lastValueFrom(response$.pipe(takeWhile((r) => r.isRunning === true, true)));
  }

  // ============================================================================
  // DSL Search Helpers
  // ============================================================================

  /**
   * Execute a DSL request, logging it and its response to the inspector when one is provided
   */
  private async executeDslSearch(
    request: IEsSearchRequest,
    searchOptions: ISearchOptions,
    params: IDslSearchParams,
    inspector: IDslSearchOptions['inspector'],
    searchSessionId?: string
  ): Promise<any> {
    const requestResponder = inspector?.adapter.start(inspector.title, {
      description: inspector.description,
      searchSessionId,
    });

    // Stats go first: the Inspector opens on the first tab to become available, which should be
    // Statistics (as it is for search source requests), not Request.
    if (inspector?.getRequestStats) {
      requestResponder?.stats(inspector.getRequestStats());
    } else if (params.index && typeof params.index === 'object') {
      requestResponder?.stats(getDslRequestInspectorStats(params.index));
    }
    requestResponder?.json((request.params?.body ?? {}) as Record<string, unknown>);

    try {
      const response = await this.executeSearch(request, searchOptions);

      requestResponder?.stats(getDslResponseInspectorStats(response.rawResponse));
      requestResponder?.ok({
        json: { rawResponse: response.rawResponse },
        isCached: response.isCached,
        requestParams: response.requestParams,
      });

      return response;
    } catch (error) {
      requestResponder?.error({
        json: 'attributes' in error ? error.attributes : { message: error.message },
      });
      throw error;
    }
  }

  private async applyDslKibanaQueryContext(params: IDslSearchParams): Promise<IDslSearchParams> {
    const {
      timeRange,
      timeField,
      kibanaFilters = [],
      kqlQuery,
    } = params.kibanaQueryContext as KibanaQueryContext;
    const esQueryConfig = await this.deps.getEsQueryConfig();

    const timeFilter = timeRange && getTime(undefined, timeRange, { fieldName: timeField });
    const contextFilters = [...kibanaFilters, ...(timeFilter ? [timeFilter] : [])];
    const contextQueries = castArray(kqlQuery ?? []).filter(isOfQueryType);

    if (!contextFilters.length && !contextQueries.length) {
      return params;
    }

    const contextQuery = buildEsQuery(undefined, contextQueries, contextFilters, esQueryConfig);
    if (params.query) {
      contextQuery.bool.must.push(params.query);
    }

    return { ...params, query: contextQuery };
  }

  private buildDslRequest(params: IDslSearchParams, options?: IDslSearchOptions): IEsSearchRequest {
    const {
      index: _,
      query,
      aggs,
      size,
      sort,
      fields,
      _source,
      runtimeMappings,
      highlight,
      kibanaQueryContext: _kibanaQueryContext,
      projectRouting: _projectRouting,
      trackTotalHits,
      ...rest
    } = params;
    const body: Record<string, any> = {
      query,
      aggs,
      size,
      sort,
      fields,
      _source,
      runtime_mappings: runtimeMappings,
      highlight,
      // Allow any additional parameters for safe backwards compatibility in the DSL expression function
      // It could make sense to lock this down further if we get more confident or if expression functions
      // can no longer be used directly in Canvas
      ...rest,
    };

    const { index: paramsIndex } = params;
    const isDataView = typeof paramsIndex !== 'string';
    const preference = this.deps.getRequestPreference?.();

    return {
      params: {
        index: isDataView ? paramsIndex.getIndexPattern() : paramsIndex,
        // hidden indices for data views that
        // allow them, and the shard preference (which keeps search_after pages on the same copies)
        ...(isDataView && paramsIndex.getAllowHidden() && { expand_wildcards: 'all' }),
        ...(preference && { preference }),
        ...(trackTotalHits !== undefined && { track_total_hits: trackTotalHits }),
        body,
      },
    };
  }

  private mapDslOptions(options?: IDslSearchOptions, params?: IDslSearchParams): ISearchOptions {
    return {
      ...this.mapBaseOptions(options),
      strategy: 'ese' as typeof ENHANCED_ES_SEARCH_STRATEGY,
      indexPattern: typeof params?.index === 'object' ? params.index : undefined,
      projectRouting: params?.projectRouting,
    };
  }

  private buildDslPagination(
    rawResponse: any,
    originalParams: IDslSearchParams,
    options?: IDslSearchOptions,
    previouslyLoadedCount = 0
  ): IDslPagination<boolean> {
    const self = this;
    const lastHit = rawResponse.hits?.hits?.at?.(-1);
    // Total hits is for the whole query, so it is compared against everything loaded so far
    const currentCount = previouslyLoadedCount + (rawResponse.hits?.hits?.length ?? 0);
    const responseTotal: number | undefined =
      typeof rawResponse.hits?.total === 'number'
        ? rawResponse.hits.total
        : rawResponse.hits?.total?.value;

    // A page with fewer hits than requested means every shard that responded is exhausted. The total
    // can still be higher, e.g. when a shard failed, but those hits can never be loaded.
    const { size } = originalParams;
    const isShortPage = size !== undefined && (rawResponse.hits?.hits?.length ?? 0) < size;

    // Without a total from the caller or the response there is no way to know, so assume none
    const hasNextPage = (totalHits: number | undefined = responseTotal): boolean =>
      Boolean(lastHit?.sort) && !isShortPage && totalHits !== undefined && totalHits > currentCount;

    return {
      hasNextPage,
      nextPage: async (pageOptions): Promise<IDslPaginatedSearchResult<boolean> | null> => {
        // When the response has no total the caller owns the decision to page, using `hasNextPage`
        if (!lastHit?.sort || (responseTotal !== undefined && !hasNextPage())) {
          return null;
        }

        const { abortSignal, executionContext, inspectorTitle, inspectorDescription } =
          pageOptions ?? {};

        // Later pages have their own lifecycle: they are not part of the first page's search
        // session or abort signal, and are only logged when the caller asks for it
        const paginationOptions: IDslSearchOptions = {
          ...options,
          abortSignal,
          executionContext: executionContext ?? options?.executionContext,
          sessionId: undefined,
        };
        const paginationInspector = options?.inspector && {
          ...options.inspector,
          title: inspectorTitle ?? options.inspector.title,
          description: inspectorDescription ?? options.inspector.description,
        };

        // Build next search with search_after
        const nextParams: IDslSearchParams = {
          ...originalParams,
        };

        const request = self.buildDslRequest(nextParams, paginationOptions);
        if (request.params && typeof request.params !== 'string') {
          (request.params as any).body.search_after = lastHit.sort;
        }

        const nextResponse = await self.executeDslSearch(
          request,
          self.mapDslOptions(paginationOptions, nextParams),
          nextParams,
          paginationInspector
        );

        return {
          rawResponse: nextResponse.rawResponse,
          pagination: self.buildDslPagination(
            nextResponse.rawResponse,
            nextParams,
            paginationOptions,
            currentCount
          ),
        };
      },
    };
  }

  // ============================================================================
  // ES|QL Search Helpers
  // ============================================================================

  private buildEsqlRequest(params: IEsqlSearchParams): IKibanaSearchRequest<ESQLSearchParams> {
    return {
      params: {
        query: params.query,
        params: params.params as any,
        filter: params.filter as any,
        time_zone: params.timeZone,
        locale: params.locale,
        dropNullColumns: params.dropNullColumns,
        ...(params.maxRows !== undefined ? { max_rows: params.maxRows } : {}),
        include_execution_metadata: params.includeExecutionMetadata,
        ...(params.columnMetadata ? { settings: { column_metadata: true } } : {}),
        ...(params.profile ? { profile: true } : {}),
      },
    };
  }

  private async applyEsqlSearchContext(params: IEsqlSearchParams): Promise<IEsqlSearchParams> {
    const {
      timeRange,
      timeField,
      kibanaFilters = [],
      kqlQuery,
      esqlVariables = [],
    } = params.kibanaQueryContext ?? {};
    const esQueryConfig = await this.deps.getEsQueryConfig();

    // this is for backward compatibility, if the query is of fields or functions type
    // and the query is not set with ?? in the query, we should set it
    // https://github.com/elastic/elasticsearch/pull/122459
    // TODO: remove with fixESQLQueryWithVariables in the next major release
    const esqlQuery = fixESQLQueryWithVariables(params.query, esqlVariables);

    const timeFilter = timeRange && getTime(undefined, timeRange, { fieldName: timeField });
    const contextFilters = [...kibanaFilters, ...(timeFilter ? [timeFilter] : [])];
    const contextQueries = castArray(kqlQuery ?? []).filter(isOfQueryType);
    const contextFilter =
      contextFilters.length || contextQueries.length
        ? buildEsQuery(undefined, contextQueries, contextFilters, esQueryConfig)
        : undefined;

    // ES|QL does not allow mixing positional and named params, so context params are only
    // valid alongside named params from the caller
    const namedParams = [
      ...(params.params ?? []),
      ...(getNamedParams(esqlQuery, timeRange, esqlVariables) ?? []),
    ] as NonNullable<IEsqlSearchParams['params']>;

    return {
      ...params,
      // Named params come from the query as written, as a pill value could contain a `?param` text
      query: await appendEsqlFiltersToESQLQuery(esqlQuery, kibanaFilters),
      params: namedParams.length ? namedParams : undefined,
      filter: this.mergeEsqlFilters(contextFilter, params.filter),
    };
  }

  private mergeEsqlFilters(
    contextFilter: ReturnType<typeof buildEsQuery> | undefined,
    filter: IEsqlSearchParams['filter']
  ): IEsqlSearchParams['filter'] {
    if (!contextFilter || !filter) {
      return contextFilter ?? filter;
    }

    return {
      bool: {
        ...contextFilter.bool,
        filter: [...contextFilter.bool.filter, ...castArray(filter)],
      },
    };
  }

  private mapEsqlOptions(
    options: IEsqlSearchOptions | undefined,
    params: IEsqlSearchParams,
    strategy: typeof ESQL_ASYNC_SEARCH_STRATEGY | typeof ESQL_STREAM_SEARCH_STRATEGY
  ): ISearchOptions {
    return {
      ...this.mapBaseOptions(options),
      approximation: params.approximation,
      projectRouting: params.projectRouting,
      strategy,
    };
  }

  // ============================================================================
  // EQL Search Helpers
  // ============================================================================

  private buildEqlRequest(params: IEqlSearchParams, options?: IEqlSearchOptions): IEsSearchRequest {
    return {
      params: {
        index: typeof params.index === 'string' ? params.index : params.index.getIndexPattern(),
        body: {
          query: params.query as any,
          filter: params.filter as any,
          size: params.size as any,
          fields: params.fields as any,
          runtime_mappings: params.runtimeMappings as any,
          event_category_field: options?.eventCategoryField as any,
          timestamp_field: options?.timestampField as any,
          tiebreaker_field: options?.tiebreakerField as any,
        },
      },
    };
  }

  private mapEqlOptions(
    options: IEqlSearchOptions | undefined,
    strategy: typeof EQL_SEARCH_STRATEGY
  ): ISearchOptions {
    return {
      ...this.mapBaseOptions(options),
      strategy,
    };
  }

  // ============================================================================
  // SQL Search Helpers
  // ============================================================================

  private buildSqlRequest(params: ISqlSearchParams, options?: ISqlSearchOptions): IEsSearchRequest {
    return {
      params: {
        body: {
          query: params.query,
          params: params.params,
          fetch_size: params.fetchSize,
          filter: params.filter,
          time_zone: options?.timeZone,
        } as any,
      },
    };
  }

  private mapSqlOptions(
    options: ISqlSearchOptions | undefined,
    strategy: typeof SQL_SEARCH_STRATEGY
  ): ISearchOptions {
    return {
      ...this.mapBaseOptions(options),
      strategy,
    };
  }

  // ============================================================================
  // Common Helpers
  // ============================================================================

  private mapBaseOptions(options?: IBaseSearchOptions): Partial<ISearchOptions> {
    if (!options) {
      return {};
    }

    return {
      abortSignal: options.abortSignal,
      sessionId: options.sessionId,
      executionContext: options.executionContext,
    };
  }
}

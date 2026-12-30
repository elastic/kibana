/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Logger } from '@kbn/core/server';
import { catchError, tap } from 'rxjs';
import { getKbnServerError } from '@kbn/kibana-utils-plugin/server';
import type { IKibanaSearchResponse, IKibanaSearchRequest } from '@kbn/search-types';
import type { SqlQueryRequest } from '@elastic/elasticsearch/lib/api/types';
import type { EsqlAsyncQueryResponse } from '@elastic/elasticsearch/lib/api/types';
import type { ESQLSearchParams } from '@kbn/es-types';
import type { WithRequiredProperty } from '@kbn/utility-types';
import { ensureApproximationLicense } from '@kbn/esql-utils';
import { toAsyncKibanaSearchResponse } from './response_utils';
import {
  getCommonDefaultAsyncSubmitParams,
  getCommonDefaultAsyncGetParams,
  getAsStreamWithRetryOption,
} from '../common/async_utils';
import { pollSearch } from '../../../../common';
import { getKbnSearchError } from '../../report_search_error';
import type { ISearchStrategy, SearchStrategyDependencies } from '../../types';
import type { IAsyncSearchOptions } from '../../../../common';
import type { SearchConfigSchema } from '../../../config';

// `drop_null_columns` is going to change the response
// now we get `all_columns` and `columns`
// `columns` contain only columns with data
// `all_columns` contain everything
type ESQLQueryRequest = ESQLSearchParams & SqlQueryRequest;

export const esqlAsyncSearchStrategyProvider = (
  searchConfig: SearchConfigSchema,
  logger: Logger
): ISearchStrategy<
  IKibanaSearchRequest<ESQLQueryRequest>,
  IKibanaSearchResponse<EsqlAsyncQueryResponse>
> => {
  function cancelEsqlAsyncSearch(
    id: string,
    { esClient }: Pick<SearchStrategyDependencies, 'esClient'>
  ) {
    return esClient.asCurrentUser.esql.asyncQueryDelete(
      { id },
      {
        meta: true,
        // we don't want the ES client to retry (default value is 3)
        maxRetries: 0,
      }
    );
  }

  function stopEsqlAsyncSearch(
    id: string,
    options: IAsyncSearchOptions,
    { esClient }: Pick<SearchStrategyDependencies, 'esClient'>
  ) {
    return esClient.asCurrentUser.esql.asyncQueryStop(
      { id },
      {
        ...options.transport,
        signal: options.abortSignal,
        meta: true,
        asStream: getAsStreamWithRetryOption(options.stream),
        requestTimeout: 10_000, // The P99 latency for this API is around 9s and 10s is a good compromise between waiting for partial results and not keeping the UI blocked.
      }
    );
  }

  function getEsqlAsyncSearch(
    { id, ...request }: WithRequiredProperty<IKibanaSearchRequest<ESQLQueryRequest>, 'id'>,
    options: IAsyncSearchOptions,
    { esClient }: SearchStrategyDependencies
  ) {
    const params = {
      ...getCommonDefaultAsyncGetParams(searchConfig, options),
      ...(request.params?.keep_alive ? { keep_alive: request.params.keep_alive } : {}),
    };

    return esClient.asCurrentUser.esql.asyncQueryGet(
      {
        id,
        ...params,
        // FIXME: the drop_null_columns param shouldn't be needed here once https://github.com/elastic/elasticsearch/issues/138439 is resolved
        drop_null_columns: request.params?.dropNullColumns,
      },
      {
        ...options.transport,
        signal: options.abortSignal,
        meta: true,
        asStream: getAsStreamWithRetryOption(options.stream),
        requestTimeout: 600_000, // 10 minutes, making this huge enough that it should never interfere with the `wait_for_completion_timeout` param, which is what should be controlling the timeout of the search request.
      }
    );
  }

  async function submitEsqlSearch(
    request: IKibanaSearchRequest<ESQLQueryRequest>,
    options: IAsyncSearchOptions,
    { esClient, licensing }: SearchStrategyDependencies
  ) {
    if (!request.params) throw new Error('Missing request params');
    const { dropNullColumns, ...requestParams } = request.params;

    const license = await licensing?.getLicense();
    const validLicense = ensureApproximationLicense(license);

    if (!validLicense && options.approximation) {
      logger.warn(
        'Dropping approximation:true from ESQL search because approximation is not supported at your license level. Upgrade to Enterprise license to enable fast mode.'
      );
    }

    const params = {
      ...(await getCommonDefaultAsyncSubmitParams(searchConfig, options)),
      ...(validLicense &&
        options.approximation !== undefined && { approximation: options.approximation }),
      ...requestParams,
    };

    return esClient.asCurrentUser.esql.asyncQuery(
      {
        ...params,
        ...(dropNullColumns ? { drop_null_columns: true } : {}),
      },
      {
        ...options.transport,
        signal: options.abortSignal,
        meta: true,
        asStream: getAsStreamWithRetryOption(options.stream),
      }
    );
  }

  function esqlAsyncSearch(
    { id, ...request }: IKibanaSearchRequest<ESQLQueryRequest>,
    searchOptions: IAsyncSearchOptions,
    deps: SearchStrategyDependencies
  ) {
    // The abortSignal of the search route comes from getRequestAbortedSignal and fires if the HTTP
    // request is aborted. That must not cancel the async request: the browser polls it over several
    // requests and may still stop it to get partial results. A caller that polls here until the
    // request completes sets `cancelOnAbort`, and its signal does cancel it.
    const { abortSignal, ...optionsWithoutSignal } = searchOptions;
    const options: IAsyncSearchOptions = searchOptions.cancelOnAbort
      ? searchOptions
      : optionsWithoutSignal;
    const search = async () => {
      const response = await (!id
        ? // the submit is never aborted, as its response has the id that cancels the request
          submitEsqlSearch({ id, ...request }, optionsWithoutSignal, deps)
        : options.returnIntermediateResults
          ? stopEsqlAsyncSearch(id, options, deps)
          : getEsqlAsyncSearch({ id, ...request }, options, deps));

      const { body, headers, meta } = response;

      const searchResponse = toAsyncKibanaSearchResponse(
        body as EsqlAsyncQueryResponse, // We can remove this cast after https://github.com/elastic/elasticsearch-js/issues/3215
        headers,
        meta?.request?.params
      );

      // An abort during the submit had no id to cancel
      if (!id && searchResponse.isRunning && options.abortSignal?.aborted) {
        id = searchResponse.id;
        await cancel();
      }

      return searchResponse;
    };

    const cancel = async () => {
      if (!id || options.isStored) return;
      try {
        await cancelEsqlAsyncSearch(id, deps);
      } catch (e) {
        // A 404 means either this search request does not exist, or that it is already cancelled
        if (e.meta?.statusCode === 404) return;

        // Log all other (unexpected) error messages
        logger.error(`cancelEsqlAsyncSearch error: ${e.message}`);
      }
    };

    return pollSearch(search, cancel, {
      pollInterval: searchConfig.asyncSearch.pollInterval,
      ...options,
    }).pipe(
      tap((response) => (id = response.id)),
      catchError((e) => {
        throw getKbnSearchError(e);
      })
    );
  }

  return {
    /**
     * @param request
     * @param options
     * @param deps `SearchStrategyDependencies`
     * @returns `Observable<IKibanaResponse<EsqlAsyncQueryResponse>>`
     * @throws `KbnSearchError`
     */
    search: (request, options: IAsyncSearchOptions, deps) => {
      logger.debug(() => `search ${JSON.stringify(request) || request.id}`);
      return esqlAsyncSearch(request, options, deps);
    },

    /**
     * @param id async search ID to cancel, as returned from _async_search API
     * @param options
     * @param deps `SearchStrategyDependencies`
     * @returns `Promise<void>`
     * @throws `KbnServerError`
     */

    cancel: async (id, options, deps) => {
      logger.debug(`cancel ${id}`);
      try {
        await cancelEsqlAsyncSearch(id, deps);
      } catch (e) {
        throw getKbnServerError(e);
      }
    },

    /**
     *
     * @param id async search ID to extend, as returned from _async_search API
     * @param keepAlive
     * @param options
     * @param deps `SearchStrategyDependencies`
     * @returns `Promise<void>`
     * @throws `KbnServerError`
     */
    extend: async (id, keepAlive, options, { esClient }) => {
      logger.debug(`extend ${id} by ${keepAlive}`);
      try {
        await esClient.asCurrentUser.esql.asyncQueryGet(
          { id, keep_alive: keepAlive },
          { ...options.transport, signal: options.abortSignal, meta: true }
        );
      } catch (e) {
        throw getKbnServerError(e);
      }
    },
  };
};

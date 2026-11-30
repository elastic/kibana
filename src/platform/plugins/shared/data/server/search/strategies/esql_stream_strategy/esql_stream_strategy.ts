/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Logger } from '@kbn/core/server';
import type { Readable } from 'stream';
import { catchError, from, map } from 'rxjs';
import type { IKibanaSearchResponse, IKibanaSearchRequest } from '@kbn/search-types';
import type { SqlQueryRequest } from '@elastic/elasticsearch/lib/api/types';
import type { ESQLSearchParams } from '@kbn/es-types';
import type { WithRequiredProperty } from '@kbn/utility-types';
import { ensureApproximationLicense } from '@kbn/esql-utils';
import { sanitizeRequestParams } from '../../sanitize_request_params';
import {
  getCommonDefaultAsyncSubmitParams,
  getCommonDefaultAsyncGetParams,
} from '../common/async_utils';
import type { IAsyncSearchOptions } from '../../../../common';
import { getKbnSearchError } from '../../report_search_error';
import type { ISearchStrategy, SearchStrategyDependencies } from '../../types';
import type { SearchConfigSchema } from '../../../config';

// The client defaults to compatible-with media types on Content-Type, and Elasticsearch requires
// Accept to use the same form, so both are set to their plain, non-versioned values.
const STREAM_HEADERS = {
  'content-type': 'application/json',
  accept: 'application/x-ndjson',
} as const;

type ESQLQueryRequest = ESQLSearchParams & SqlQueryRequest;

export const esqlStreamStrategyProvider = (
  searchConfig: SearchConfigSchema,
  logger: Logger
): ISearchStrategy<IKibanaSearchRequest<ESQLQueryRequest>, IKibanaSearchResponse<Readable>> => {
  async function postEsqlStream(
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

    // Unlike `esql.asyncQuery`, `transport.request` does not split params, so do it here

    return esClient.asCurrentUser.transport.request(
      {
        method: 'POST',
        path: '/_query/stream',
        body: {
          query: params.query,
          params: params.params,
          store: 'none',
        },
      },
      {
        ...options.transport,
        headers: { ...options.transport?.headers, ...STREAM_HEADERS },
        signal: options.abortSignal,
        meta: true,
        asStream: true,
      }
    );
  }

  function getEsqlStream(
    { id, ...request }: WithRequiredProperty<IKibanaSearchRequest<ESQLQueryRequest>, 'id'>,
    options: IAsyncSearchOptions,
    { esClient }: SearchStrategyDependencies
  ) {
    const params = {
      ...getCommonDefaultAsyncGetParams(searchConfig, options),
      ...(request.params?.keep_alive ? { keep_alive: request.params.keep_alive } : {}),
      wait_timeout: 100,
    };

    return esClient.asCurrentUser.transport.request(
      {
        method: 'GET',
        path: `/_query/stream/${encodeURIComponent(id)}`,
        querystring: params,
      },
      {
        ...options.transport,
        headers: { ...options.transport?.headers, ...STREAM_HEADERS },
        signal: options.abortSignal,
        meta: true,
        asStream: true,
        requestTimeout: 600_000, // 10 minutes, making this huge enough that it should never interfere with the `wait_for_completion_timeout` param, which is what should be controlling the timeout of the search request.
      }
    );
  }

  /**
   * Passes the Elasticsearch response stream through untouched; consumers read it.
   */
  const toStreamResponse = ({
    body,
    headers,
    meta,
  }: Awaited<ReturnType<typeof postEsqlStream>>): IKibanaSearchResponse<Readable> => ({
    id: headers?.['x-elasticsearch-async-id'] as string | undefined,
    rawResponse: body as Readable,
    ...(headers?.warning ? { warning: headers.warning } : {}),
    ...(meta?.request?.params ? { requestParams: sanitizeRequestParams(meta.request.params) } : {}),
  });

  return {
    search: (request, options, deps) => {
      logger.debug(() => `stream search ${JSON.stringify(request) || request.id}`);
      const response = request.id
        ? getEsqlStream({ id: request.id, ...request }, options, deps)
        : postEsqlStream(request, options, deps);

      return from(response).pipe(
        map(toStreamResponse),
        catchError((e) => {
          throw getKbnSearchError(e);
        })
      );
    },
  };
};

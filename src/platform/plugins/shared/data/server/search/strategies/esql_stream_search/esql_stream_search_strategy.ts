/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { from } from 'rxjs';
import type { Logger } from '@kbn/core/server';
import type { IKibanaSearchRequest, IKibanaSearchResponse } from '@kbn/search-types';
import type { ESQLSearchParams } from '@kbn/es-types';
import type { Readable } from 'stream';
import { getKbnSearchError, KbnSearchError } from '../../report_search_error';
import { sanitizeRequestParams } from '../../sanitize_request_params';
import { getAsStreamWithRetryOption } from '../common/async_utils';
import type { ISearchStrategy } from '../../types';

/**
 * Passes `POST /_query/stream` through untouched: the NDJSON response of
 * Elasticsearch (columns line, values lines and a footer line) is returned as a raw stream, which
 * the search route pipes into the HTTP response without buffering or parsing it.
 *
 * The feature is only available in Elasticsearch snapshot builds for now.
 */
export const esqlStreamSearchStrategyProvider = (
  logger: Logger
): ISearchStrategy<IKibanaSearchRequest<ESQLSearchParams>, IKibanaSearchResponse<Readable>> => ({
  search: (request, { abortSignal }, { esClient }) => {
    if (!request.params) {
      throw new KbnSearchError('Missing request params', 400);
    }

    const search = async () => {
      try {
        const {
          dropNullColumns,
          offset,
          max_rows: maxRows,
          ...body
        } = request.params as ESQLSearchParams;
        logger.debug(() => `search ${JSON.stringify(request)}`);

        // With an id, the next page of a stored stream is read: `GET /_query/stream/{id}`
        const requestParams = request.id
          ? {
              method: 'GET',
              path: `/_query/stream/${encodeURIComponent(request.id)}`,
              querystring: {
                ...(offset !== undefined ? { offset } : {}),
                ...(maxRows !== undefined ? { max_rows: maxRows } : {}),
              },
            }
          : {
              method: 'POST',
              path: '/_query/stream',
              querystring: {
                ...(dropNullColumns ? { drop_null_columns: true } : {}),
              },
              body: {
                ...body,
                ...(maxRows !== undefined ? { max_rows: maxRows } : {}),
                // Keeps what doesn't fit in `max_rows` so the next pages can be read with the
                // `stream_id` of the response. Without it the rest of the rows is dropped.
                store: 'all',
              },
            };

        const { body: stream, meta } = await esClient.asCurrentUser.transport.request<Readable>(
          requestParams,
          {
            // Cancelling the HTTP request must cancel the query: unlike the async APIs, the
            // query only lives as long as this connection.
            signal: abortSignal,
            meta: true,
            asStream: getAsStreamWithRetryOption(true),
            // we don't want the ES client to retry (default value is 3)
            maxRetries: 0,
            headers: {
              // The endpoint only answers NDJSON; the client's default `Accept` is the
              // compatible-with JSON one, which it rejects with a 400.
              accept: 'application/x-ndjson',
              'content-type': 'application/json',
              // `asStream` bypasses the transport decompression
              'accept-encoding': 'identity',
            },
          }
        );

        return {
          rawResponse: stream,
          isPartial: false,
          isRunning: false,
          ...(meta?.request?.params
            ? { requestParams: sanitizeRequestParams(meta.request.params) }
            : {}),
        };
      } catch (e) {
        throw getKbnSearchError(e);
      }
    };

    return from(search());
  },
});

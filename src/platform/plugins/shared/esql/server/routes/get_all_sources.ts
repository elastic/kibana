/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createHash } from 'crypto';
import type { IRouter, PluginInitializerContext } from '@kbn/core/server';
import { schema } from '@kbn/config-schema';
import { getRequestAbortedSignal } from '@kbn/data-plugin/server';
import { isRequestAbortedError } from '@kbn/es-errors';
import { SOURCES_AUTOCOMPLETE_ROUTE } from '@kbn/esql-types';
import { EsqlService } from '@kbn/esql-server-utils';
import { routeSecurity } from './route_security';

export const registerGetSourcesRoute = (router: IRouter, { logger }: PluginInitializerContext) => {
  router.get(
    {
      path: `${SOURCES_AUTOCOMPLETE_ROUTE}{scope}`,
      validate: {
        params: schema.object({
          scope: schema.oneOf(
            [schema.literal('all'), schema.literal('local'), schema.literal('remote')],
            {
              defaultValue: 'local', // Default to 'local' if no scope is provided
            }
          ),
        }),
        query: schema.object({
          projectRouting: schema.maybe(schema.string({ maxLength: 1024 })),
        }),
      },
      security: routeSecurity,
    },
    async (requestHandlerContext, request, response) => {
      const signal = getRequestAbortedSignal(request.events.aborted$);

      try {
        const { scope } = request.params;
        const { projectRouting } = request.query;
        const core = await requestHandlerContext.core;
        const service = new EsqlService({
          client: core.elasticsearch.client.asCurrentUser,
        });
        const result = await service.getAllIndices(scope, projectRouting, signal);

        if (signal.aborted) {
          return response.custom({
            statusCode: 499,
            body: { message: 'Client closed request' },
          });
        }

        // Callers without a user cache key must not share cached results across logins.
        if (!request.headers['user-hash']) {
          return response.ok({ body: result });
        }

        const body = JSON.stringify(result);
        const etag = createHash('sha256').update(body).digest('hex');
        const headers = {
          'content-type': 'application/json',
          etag,
          vary: 'accept-encoding, user-hash',
          'cache-control': 'private, max-age=15, stale-while-revalidate=45',
        };
        const ifNoneMatch = request.headers['if-none-match'];
        const tags = Array.isArray(ifNoneMatch) ? ifNoneMatch.join(',') : ifNoneMatch;
        const matches = tags?.split(',').some((tag) => {
          // Hapi quotes ETags and may append a compression suffix (e.g. -gzip).
          const hash = tag.trim().replace(/^W\//, '').replace(/^"|"$/g, '').split('-')[0];
          return hash === '*' || hash === etag;
        });
        if (matches) {
          return response.notModified({ headers });
        }

        return response.ok({
          body,
          headers,
        });
      } catch (error) {
        if (signal.aborted && isRequestAbortedError(error)) {
          return response.custom({
            statusCode: 499,
            body: { message: 'Client closed request' },
          });
        }

        logger.get().debug(error);
        throw error;
      }
    }
  );
};

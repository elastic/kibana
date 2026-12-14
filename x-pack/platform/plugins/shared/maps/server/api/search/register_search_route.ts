/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { asCodeSearchRequestSchema } from '@kbn/as-code-shared-schemas';
import { writeErrorHandler } from '@kbn/as-code-utils';
import type { VersionedRouter } from '@kbn/core-http-server';
import type { Logger, RequestHandlerContext } from '@kbn/core/server';
import { MAP_API_VERSION, MAPS_API_PATH } from '../../../common/constants';
import { search } from './search';
import { searchResponseBodySchema } from './schemas';

export function registerSearchRoute(
  router: { versioned: VersionedRouter<RequestHandlerContext> },
  logger: Logger
) {
  router.versioned
    .get({
      path: MAPS_API_PATH,
      access: 'internal',
      summary: 'Search maps',
      security: {
        authz: {
          enabled: false,
          reason: 'Relies on the saved objects client for authorization',
        },
      },
    })
    .addVersion(
      {
        version: MAP_API_VERSION,
        validate: {
          request: { query: asCodeSearchRequestSchema },
          response: {
            200: { body: () => searchResponseBodySchema, description: 'success' },
            400: { description: 'invalid request' },
            403: { description: 'forbidden' },
            500: { description: 'internal server error' },
          },
        },
      },
      async (ctx, req, res) => {
        try {
          const { core } = await ctx.resolve(['core']);
          const body = await search(core.savedObjects.client, req.query);
          return res.ok({ body });
        } catch (e) {
          return writeErrorHandler(e, res, logger, req);
        }
      }
    );
}

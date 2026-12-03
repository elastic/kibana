/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { VersionedRouter } from '@kbn/core-http-server';
import type { Logger, RequestHandlerContext } from '@kbn/core/server';
import { MAP_API_VERSION, MAPS_API_PATH } from '../../../common/constants';
import { create } from './create';
import { createRequestBodySchema, createResponseBodySchema } from './schemas';

export function registerCreateRoute(
  router: { versioned: VersionedRouter<RequestHandlerContext> },
  logger: Logger
) {
  router.versioned
    .post({
      path: MAPS_API_PATH,
      access: 'internal',
      summary: 'Create a map',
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
          request: {
            body: createRequestBodySchema,
          },
          response: {
            201: { body: () => createResponseBodySchema, description: 'created' },
            400: { description: 'invalid request' },
            403: { description: 'forbidden' },
            500: { description: 'internal server error' },
          },
        },
      },
      async (ctx, req, res) => {
        try {
          const { core } = await ctx.resolve(['core']);
          const body = await create(core.savedObjects.client, req.body);
          return res.created({ body });
        } catch (e) {
          if (e.isBoom && e.output.statusCode === 403) {
            return res.forbidden({ body: { message: e.message } });
          }
          logger.error(e.stack ?? e.message);
          throw e;
        }
      }
    );
}

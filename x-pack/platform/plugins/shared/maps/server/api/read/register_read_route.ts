/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { VersionedRouter } from '@kbn/core-http-server';
import type { Logger, RequestHandlerContext } from '@kbn/core/server';
import { z } from '@kbn/zod';
import { MAX_SAVED_OBJECT_ID_LENGTH } from '@kbn/core-saved-objects-server';
import { MAP_API_VERSION, MAPS_API_PATH } from '../../../common/constants';
import { read } from './read';
import { getReadResponseBodySchema } from './schemas';

export function registerReadRoute(
  router: { versioned: VersionedRouter<RequestHandlerContext> },
  logger: Logger
) {
  router.versioned
    .get({
      path: `${MAPS_API_PATH}/{id}`,
      access: 'internal',
      summary: 'Get a map',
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
        validate: () => ({
          request: {
            params: z.object({ id: z.string().max(MAX_SAVED_OBJECT_ID_LENGTH) }).strict(),
          },
          response: {
            200: { body: () => getReadResponseBodySchema(), description: 'success' },
            403: { description: 'forbidden' },
            404: { description: 'not found' },
            500: { description: 'internal server error' },
          },
        }),
      },
      async (ctx, req, res) => {
        try {
          const { core } = await ctx.resolve(['core']);
          const { body, resolveHeaders } = await read(core.savedObjects.client, req.params.id);
          return res.ok({ body, headers: resolveHeaders });
        } catch (e) {
          if (e.isBoom && e.output.statusCode === 404) {
            return res.notFound({
              body: { message: `A map with ID [${req.params.id}] was not found.` },
            });
          }
          if (e.isBoom && e.output.statusCode === 403) {
            return res.forbidden({ body: { message: e.message } });
          }
          logger.error(e.stack ?? e.message);
          throw e;
        }
      }
    );
}

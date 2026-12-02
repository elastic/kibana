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
import { deleteMap } from './delete';

export function registerDeleteRoute(
  router: { versioned: VersionedRouter<RequestHandlerContext> },
  logger: Logger
) {
  router.versioned
    .delete({
      path: `${MAPS_API_PATH}/{id}`,
      access: 'internal',
      summary: 'Delete a map',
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
            params: z.object({ id: z.string().max(MAX_SAVED_OBJECT_ID_LENGTH) }).strict(),
          },
          response: {
            204: { description: 'deleted' },
            403: { description: 'forbidden' },
            404: { description: 'not found' },
            500: { description: 'internal server error' },
          },
        },
      },
      async (ctx, req, res) => {
        try {
          const { core } = await ctx.resolve(['core']);
          await deleteMap(core.savedObjects.client, req.params.id);
          return res.noContent();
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

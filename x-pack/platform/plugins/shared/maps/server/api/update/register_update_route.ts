/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { writeErrorHandler } from '@kbn/as-code-utils';
import type { VersionedRouter } from '@kbn/core-http-server';
import type { Logger, RequestHandlerContext } from '@kbn/core/server';
import { MAX_SAVED_OBJECT_ID_LENGTH } from '@kbn/core-saved-objects-server';
import { z } from '@kbn/zod';
import { MAP_API_VERSION, MAPS_API_PATH } from '../../../common/constants';
import { update } from './update';
import { getUpdateRequestBodySchema, getUpdateResponseBodySchema } from './schemas';

export function registerUpdateRoute(
  router: { versioned: VersionedRouter<RequestHandlerContext> },
  logger: Logger
) {
  router.versioned
    .put({
      path: `${MAPS_API_PATH}/{id}`,
      access: 'internal',
      summary: 'Update a map',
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
            params: z
              .object({
                id: z.string().max(MAX_SAVED_OBJECT_ID_LENGTH).meta({
                  description: 'The unique ID of the map to be updated.',
                }),
              })
              .strict(),
            body: getUpdateRequestBodySchema(),
          },
          response: {
            200: { body: () => getUpdateResponseBodySchema(), description: 'updated' },
            400: { description: 'invalid request' },
            403: { description: 'forbidden' },
            404: { description: 'not found' },
            500: { description: 'internal server error' },
          },
        }),
      },
      async (ctx, req, res) => {
        try {
          const { core } = await ctx.resolve(['core']);
          const body = await update(core.savedObjects.client, req.params.id, req.body);
          return res.ok({ body });
        } catch (e) {
          if (e.isBoom && e.output.statusCode === 404) {
            return res.notFound({
              body: { message: `A map with ID [${req.params.id}] was not found.` },
            });
          }
          return writeErrorHandler(e, res, logger, req);
        }
      }
    );
}

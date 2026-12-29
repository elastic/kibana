/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IRouter, PluginInitializerContext } from '@kbn/core/server';
import { schema } from '@kbn/config-schema';
import { getRequestAbortedSignal } from '@kbn/data-plugin/server';
import { isRequestAbortedError } from '@kbn/es-errors';
import { SOURCES_BY_NAME_ROUTE } from '@kbn/esql-types';
import { EsqlService } from '@kbn/esql-server-utils';
import { routeSecurity } from './route_security';

export const registerGetSourcesByNameRoute = (
  router: IRouter,
  { logger }: PluginInitializerContext
) => {
  router.post(
    {
      path: SOURCES_BY_NAME_ROUTE,
      validate: {
        body: schema.object({
          names: schema.arrayOf(schema.string({ maxLength: 1024 }), { maxSize: 1000 }),
          scope: schema.oneOf([schema.literal('all'), schema.literal('local')], {
            defaultValue: 'local',
          }),
          projectRouting: schema.maybe(schema.string({ maxLength: 1024 })),
        }),
      },
      security: routeSecurity,
    },
    async (requestHandlerContext, request, response) => {
      const signal = getRequestAbortedSignal(request.events.aborted$);

      try {
        const { names, scope, projectRouting } = request.body;
        const core = await requestHandlerContext.core;
        const service = new EsqlService({ client: core.elasticsearch.client.asCurrentUser });
        const result = await service.getSourcesByName(names, { scope, projectRouting, signal });

        return response.ok({ body: result });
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

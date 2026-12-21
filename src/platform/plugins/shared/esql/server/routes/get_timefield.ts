/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { schema } from '@kbn/config-schema';
import type { ElasticsearchClient, IRouter, PluginInitializerContext } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import { TIMEFIELD_ROUTE } from '@kbn/esql-types';
import { getErrorStatusCode, recordRouteFailure, recordRouteSuccess } from '../metrics';
import { getMaxNestingDepth, MAX_NESTING_DEPTH } from './nesting_depth';
import { routeSecurity } from './route_security';
import { getTimeFieldLookup, resolveTimeFieldOfSources } from './time_field';

/**
 * Resolves the time field of a query.
 *
 * It is extracted from the ES|QL query if specified. If not, it asks ES|QL whether the sources have the
 * default time field '@timestamp'. In case of subqueries, it verifies that all involved sources have it.
 *
 * @returns timeField or undefined
 */
const resolveTimeField = async (
  client: ElasticsearchClient,
  query: string,
  logger: Logger,
  projectRouting: string | undefined
): Promise<{ timeField: string | undefined }> => {
  const lookup = getTimeFieldLookup(query, projectRouting);
  return {
    timeField: lookup.timeField ?? (await resolveTimeFieldOfSources(client, lookup, logger)),
  };
};

export const registerGetTimeFieldRoute = (
  router: IRouter,
  { logger }: PluginInitializerContext
) => {
  router.post(
    {
      path: TIMEFIELD_ROUTE,
      security: routeSecurity,
      validate: {
        body: schema.object({
          query: schema.string({ maxLength: 1000000 }),
          projectRouting: schema.maybe(schema.string({ maxLength: 10000 })),
        }),
      },
    },
    async (requestHandlerContext, request, response) => {
      const { query, projectRouting } = request.body;

      if (getMaxNestingDepth(query) > MAX_NESTING_DEPTH) {
        return response.badRequest({
          body: 'Query nesting depth exceeds the maximum allowed limit',
        });
      }

      const core = await requestHandlerContext.core;
      const client = core.elasticsearch.client.asCurrentUser;

      try {
        const body = await resolveTimeField(client, query, logger.get(), projectRouting);
        recordRouteSuccess('timefield');
        return response.ok({ body });
      } catch (error) {
        recordRouteFailure('timefield', getErrorStatusCode(error));
        throw error;
      }
    }
  );
};

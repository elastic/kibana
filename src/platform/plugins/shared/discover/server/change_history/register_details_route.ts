/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { lazySchema, z } from '@kbn/zod';
import type { VersionedRouter } from '@kbn/core-http-server';
import type { Logger, RequestHandlerContext } from '@kbn/core/server';
import { writeErrorHandler } from '@kbn/as-code-utils';
import {
  DISCOVER_SESSION_HISTORY_API_PATH,
  DISCOVER_SESSION_INTERNAL_API_VERSION,
} from '../../common/constants';
import { discoverSessionInternalDataSchema } from '../api/internal_schema';
import { DISCOVER_SESSION_HISTORY_OBJECT_TYPE } from './constants';
import { getActor } from './get_actor';
import { CHANGE_HISTORY_ROUTE_CONFIG, getChangeHistoryContext } from './route_context';
import { changeParamsSchema } from './schemas';

export const detailsResponseSchema = lazySchema(() =>
  z.object({
    id: z.string(),
    timestamp: z.string(),
    actor: z.object({ name: z.string(), id: z.string().optional() }),
    action: z.string(),
    snapshot: discoverSessionInternalDataSchema,
    isCurrent: z.boolean(),
    metadata: z.object({ version: z.number() }),
  })
);
/** Registers the route returning one version of a Discover session. */
export const registerDetailsRoute = (
  router: VersionedRouter<RequestHandlerContext>,
  logger: Logger
) => {
  router
    .get({
      path: `${DISCOVER_SESSION_HISTORY_API_PATH}/{changeId}`,
      summary: 'Get a version of a Discover session from its change history',
      ...CHANGE_HISTORY_ROUTE_CONFIG,
    })
    .addVersion(
      {
        version: DISCOVER_SESSION_INTERNAL_API_VERSION,
        validate: {
          request: { params: changeParamsSchema },
          response: {
            200: { body: () => detailsResponseSchema, description: 'Success' },
            403: { description: 'Forbidden' },
            404: { description: 'Not found' },
            503: { description: 'Change history is not ready' },
          },
        },
      },
      async (context, request, response) => {
        const { id, changeId } = request.params;

        try {
          const historyContext = await getChangeHistoryContext(context, response, id);
          if (historyContext.failed) return historyContext.response;
          const { client, spaceId, currentSequence } = historyContext;

          const {
            items: [item],
          } = await client.getHistory(spaceId, DISCOVER_SESSION_HISTORY_OBJECT_TYPE, id, {
            additionalFilters: [{ term: { 'event.id': changeId } }],
            size: 1,
          });
          if (!item) return response.notFound();

          return response.ok({
            body: {
              id: changeId,
              timestamp: item['@timestamp'],
              actor: getActor(item.user),
              action: item.event.action,
              snapshot: item.object.snapshot as z.output<typeof discoverSessionInternalDataSchema>,
              isCurrent: currentSequence !== undefined && item.object.sequence === currentSequence,
              metadata: { version: item.object.sequence },
            },
          });
        } catch (error) {
          return writeErrorHandler(error, response, logger, request);
        }
      }
    );
};

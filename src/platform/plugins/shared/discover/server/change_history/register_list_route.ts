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
import type { CoreSetup, Logger, RequestHandlerContext } from '@kbn/core/server';
import { i18n } from '@kbn/i18n';
import { writeErrorHandler } from '@kbn/as-code-utils';
import {
  DISCOVER_SESSION_HISTORY_API_PATH,
  DISCOVER_SESSION_INTERNAL_API_VERSION,
} from '../../common/constants';
import { discoverSessionInternalParamsSchema } from '../api/internal_schema';
import { DISCOVER_SESSION_HISTORY_OBJECT_TYPE } from './constants';
import { CHANGE_HISTORY_ROUTE_CONFIG, getChangeHistoryContext } from './route_context';

const MAX_PER_PAGE = 100;
const DEFAULT_PER_PAGE = 100;
// Elasticsearch's default `index.max_result_window`: `from + size` may not exceed it
const MAX_RESULT_WINDOW = 10000;

export const listQuerySchema = lazySchema(() =>
  z
    .object({
      page: z.coerce.number().int().min(1).max(MAX_RESULT_WINDOW).optional(),
      per_page: z.coerce.number().int().min(1).max(MAX_PER_PAGE).optional(),
    })
    .strict()
    .refine(
      ({ page = 1, per_page: perPage = DEFAULT_PER_PAGE }) => page * perPage <= MAX_RESULT_WINDOW,
      {
        message: `page * per_page must not exceed ${MAX_RESULT_WINDOW}`,
        path: ['page'],
      }
    )
);

export const listResponseSchema = lazySchema(() =>
  z.object({
    items: z.array(
      z.object({
        id: z.string(),
        timestamp: z.string(),
        actor: z.object({ name: z.string(), id: z.string().optional() }),
        action: z.string(),
        isCurrent: z.boolean(),
        comment: z.string().optional(),
        changes: z.object({ count: z.number() }).optional(),
        metadata: z.object({ version: z.number() }),
      })
    ),
    total: z.number(),
  })
);

/** Registers the route listing the versions of a Discover session. */
export const registerListRoute = (
  router: VersionedRouter<RequestHandlerContext>,
  getStartServices: CoreSetup['getStartServices'],
  logger: Logger
) => {
  router
    .get({
      path: DISCOVER_SESSION_HISTORY_API_PATH,
      summary: 'List the change history of a Discover session',
      ...CHANGE_HISTORY_ROUTE_CONFIG,
    })
    .addVersion(
      {
        version: DISCOVER_SESSION_INTERNAL_API_VERSION,
        validate: {
          request: {
            params: discoverSessionInternalParamsSchema,
            query: listQuerySchema,
          },
          response: {
            200: { body: () => listResponseSchema, description: 'Success' },
            403: { description: 'Forbidden' },
            404: { description: 'Not found' },
            503: { description: 'Change history is not ready' },
          },
        },
      },
      async (context, request, response) => {
        const { id } = request.params;

        try {
          const historyContext = await getChangeHistoryContext(context, response, id);
          if (historyContext.failed) return historyContext.response;
          const { client, spaceId, currentSequence } = historyContext;

          const { page = 1, per_page: perPage = DEFAULT_PER_PAGE } = request.query;
          const { total, items } = await client.getHistory(
            spaceId,
            DISCOVER_SESSION_HISTORY_OBJECT_TYPE,
            id,
            {
              size: perPage,
              // `page` is 1-indexed; `from` is an offset
              from: (page - 1) * perPage,
            }
          );

          const uids = new Set(items.flatMap(({ user }) => (user?.id ? [user.id] : [])));
          const profiles =
            uids.size > 0 ? await (await getStartServices())[0].userProfile.bulkGet({ uids }) : [];
          const profileByUid = new Map(profiles.map((profile) => [profile.uid, profile]));

          return response.ok({
            body: {
              total,
              items: items.map((item) => {
                const { user, metadata } = item;
                const profile = user.id ? profileByUid.get(user.id) : undefined;
                const changeCount = metadata?.changeCount;
                const restoredFrom = metadata?.restoredFrom;

                return {
                  id: item.event.id,
                  action: item.event.action,
                  isCurrent:
                    currentSequence !== undefined && item.object.sequence === currentSequence,
                  timestamp: item['@timestamp'],
                  actor: { name: profile?.user.full_name || user.name, id: user.id },
                  ...(typeof changeCount === 'number' && { changes: { count: changeCount } }),
                  ...(typeof restoredFrom === 'number' && {
                    comment: i18n.translate('discover.changeHistory.restoredFromComment', {
                      defaultMessage: 'Restored from v{version}',
                      values: { version: restoredFrom },
                    }),
                  }),
                  metadata: { version: item.object.sequence },
                };
              }),
            },
          });
        } catch (error) {
          return writeErrorHandler(error, response, logger, request);
        }
      }
    );
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { VersionedRouter } from '@kbn/core-http-server';
import type { CoreSetup, Logger, RequestHandlerContext } from '@kbn/core/server';
import { getMeta } from '@kbn/as-code-shared-schemas';
import { logRequest, writeErrorHandler } from '@kbn/as-code-utils';
import {
  DISCOVER_SESSION_HISTORY_API_PATH,
  DISCOVER_SESSION_INTERNAL_API_VERSION,
} from '../../common/constants';
import {
  discoverSessionInternalDataSchema,
  discoverSessionInternalResponseSchema,
} from '../api/internal_schema';
import { transformInternalDiscoverSessionIn } from '../api/transforms/transform_discover_session_in';
import { transformInternalDiscoverSessionOut } from '../api/transforms/transform_discover_session_out';
import { trackDiscoverSessionAction } from '../api/user_activity';
import { getStoredDiscoverSession, updateStoredDiscoverSession } from '../api/stored_session';
import { DISCOVER_SESSION_HISTORY_OBJECT_TYPE } from './constants';
import { CHANGE_HISTORY_ROUTE_CONFIG, getChangeHistoryContext } from './route_context';
import { changeParamsSchema } from './schemas';

/** Registers the route restoring a Discover session to one of its versions. */
export const registerRestoreRoute = (
  router: VersionedRouter<RequestHandlerContext>,
  userActivity: CoreSetup['userActivity'],
  logger: Logger
) => {
  router
    .post({
      path: `${DISCOVER_SESSION_HISTORY_API_PATH}/{changeId}/_restore`,
      summary: 'Restore a Discover session to a version from its change history',
      description:
        'Saves the version as a new update of the session, so the history keeps every version.',
      ...CHANGE_HISTORY_ROUTE_CONFIG,
    })
    .addVersion(
      {
        version: DISCOVER_SESSION_INTERNAL_API_VERSION,
        validate: {
          request: { params: changeParamsSchema },
          response: {
            200: { body: () => discoverSessionInternalResponseSchema, description: 'Restored' },
            403: { description: 'Forbidden' },
            404: { description: 'Not found' },
            409: { description: 'Conflict' },
            503: { description: 'Change history is not ready' },
          },
        },
      },
      async (context, request, response) => {
        const { id, changeId } = request.params;

        try {
          const historyContext = await getChangeHistoryContext(context, response, id);
          if (historyContext.failed) return historyContext.response;
          const { client, spaceId } = historyContext;

          const {
            items: [item],
          } = await client.getHistory(spaceId, DISCOVER_SESSION_HISTORY_OBJECT_TYPE, id, {
            additionalFilters: [{ term: { 'event.id': changeId } }],
            size: 1,
          });
          if (!item) return response.notFound();

          // Snapshots outlive the schema they were written with, so validate before restoring
          const snapshot = discoverSessionInternalDataSchema.safeParse(item.object.snapshot);
          if (!snapshot.success) {
            logRequest(
              logger,
              request,
              'error',
              `Discover session history snapshot [${changeId}] is invalid: ${snapshot.error.message}`
            );
            return response.customError({
              statusCode: 422,
              body: { message: 'The selected version can no longer be restored.' },
            });
          }

          const existing = await getStoredDiscoverSession(context, id);
          if (!existing) return response.notFound();

          const savedObject = await updateStoredDiscoverSession(
            context,
            id,
            transformInternalDiscoverSessionIn(snapshot.data),
            existing,
            item.object.sequence
          );
          const { sessionState } = transformInternalDiscoverSessionOut(
            savedObject.attributes,
            savedObject.references
          );

          trackDiscoverSessionAction(userActivity, 'restore', {
            id: savedObject.id,
            data: sessionState,
          });

          return response.ok({
            body: {
              id: savedObject.id,
              data: sessionState,
              meta: getMeta(savedObject),
            },
          });
        } catch (error) {
          return writeErrorHandler(error, response, logger, request);
        }
      }
    );
};

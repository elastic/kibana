/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { GET_NOTIFICATIONS_PATH, NOTIFICATION_CENTER_API_VERSION } from '../../common/routes';
import { notificationQueryParamsSchema } from '../../common/notification_schema';
import { getDisabledNamespaces } from '../lib/disabled_namespaces';
import { queryNotifications } from '../lib/query_notifications';
import { getReadState } from '../lib/read_state';
import { resolveNotificationVisibility } from '../lib/visibility';
import { NOTIFICATION_READ_AUTHZ, type NotificationRouteDeps } from './route_deps';

/**
 * `GET /internal/notification_center/notifications`
 * Validates the query params and calls the internal queryNotifications function.
 * Items carry the caller's `isRead` state. Results are limited to the current
 * space and to notifications addressed to the caller; the All privilege also
 * includes system notifications that name no user. Namespaces the caller turned
 * off are left out. Callers without a user profile get the list without `isRead`.
 */
export const registerGetNotificationsRoute = ({ router, core, logger }: NotificationRouteDeps) => {
  router.versioned
    .get({
      access: 'internal',
      path: GET_NOTIFICATIONS_PATH,
      security: NOTIFICATION_READ_AUTHZ,
    })
    .addVersion(
      {
        version: NOTIFICATION_CENTER_API_VERSION,
        validate: {
          request: { query: buildRouteValidationWithZod(notificationQueryParamsSchema) },
        },
      },
      async (_context, request, response) => {
        const [{ elasticsearch, userStorage, security }] = await core.getStartServices();
        const visibility = resolveNotificationVisibility(request, security);
        const client = userStorage.asScoped(request);
        // Preference read overlaps the read-state fetch. The search starts once the
        // disabled namespaces are known, because they belong in the query filter.
        const readState = client ? getReadState(client, logger) : undefined;
        const disabledNamespaces = client ? await getDisabledNamespaces(client, logger) : [];
        const result = await queryNotifications(
          { esClient: elasticsearch.client.asInternalUser, logger },
          visibility,
          request.query,
          readState,
          disabledNamespaces
        );
        return response.ok({ body: result });
      }
    );
};

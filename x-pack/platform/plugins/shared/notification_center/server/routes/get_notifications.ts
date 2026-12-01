/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable } from 'inversify';
import { Logger } from '@kbn/core-di';
import { CoreStart, InternalElasticsearchClient, Request, Response } from '@kbn/core-di-server';
import type {
  ElasticsearchClient,
  KibanaRequest,
  KibanaResponseFactory,
  Logger as ILogger,
  SecurityServiceStart,
} from '@kbn/core/server';
import type { UserStorageServiceStart } from '@kbn/core-user-storage-server';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { GET_NOTIFICATIONS_PATH } from '../../common/routes';
import { notificationQueryParamsSchema } from '../../common/notification_schema';
import type { NotificationQueryParamsParsed } from '../../common/types';
import { getDisabledNamespaces } from '../lib/disabled_namespaces';
import { queryNotifications } from '../lib/query_notifications';
import { getReadState } from '../lib/read_state';
import { resolveNotificationVisibility } from '../lib/visibility';
import { NOTIFICATION_READ_AUTHZ, type NotificationRouteDeps } from './route_deps';
import { registerNotificationRoute } from './register_route';

/**
 * `GET /internal/notification_center/notifications`
 * Validates the query params and calls the internal queryNotifications function.
 * Items carry the caller's `isRead` state. Results are limited to the current
 * space and to notifications addressed to the caller; the All privilege also
 * includes system notifications that name no user. Namespaces the caller turned
 * off are left out. Callers without a user profile get the list without `isRead`.
 */
@injectable()
export class GetNotificationsRoute {
  static method = 'get' as const;
  static path = GET_NOTIFICATIONS_PATH;
  static options = { access: 'internal' as const };
  static security = NOTIFICATION_READ_AUTHZ;
  static validate = {
    query: buildRouteValidationWithZod(notificationQueryParamsSchema),
  };

  constructor(
    @inject(InternalElasticsearchClient) private readonly esClient: ElasticsearchClient,
    @inject(Logger) private readonly logger: ILogger,
    @inject(CoreStart('userStorage')) private readonly userStorage: UserStorageServiceStart,
    @inject(CoreStart('security')) private readonly security: SecurityServiceStart,
    @inject(Request)
    private readonly request: KibanaRequest<unknown, NotificationQueryParamsParsed, unknown>,
    @inject(Response) private readonly response: KibanaResponseFactory
  ) {}

  async handle() {
    const visibility = resolveNotificationVisibility(this.request, this.security);
    const client = this.userStorage.asScoped(this.request);
    // Preference read overlaps the read-state fetch. The search starts once the
    // disabled namespaces are known, because they belong in the query filter.
    const readState = client ? getReadState(client, this.logger) : undefined;
    const disabledNamespaces = client ? await getDisabledNamespaces(client, this.logger) : [];
    const result = await queryNotifications(
      { esClient: this.esClient, logger: this.logger },
      visibility,
      this.request.query,
      readState,
      disabledNamespaces
    );
    return this.response.ok({ body: result });
  }
}

/** Register the list route. */
export const registerGetNotificationsRoute = ({
  router,
  core,
  logger,
}: NotificationRouteDeps): void => {
  registerNotificationRoute(router, GetNotificationsRoute, async (_context, request, response) => {
    const [{ elasticsearch, userStorage, security }] = await core.getStartServices();
    return new GetNotificationsRoute(
      elasticsearch.client.asInternalUser,
      logger,
      userStorage,
      security,
      request,
      response
    ).handle();
  });
};

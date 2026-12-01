/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable } from 'inversify';
import { Logger } from '@kbn/core-di';
import { CoreStart, Request, Response } from '@kbn/core-di-server';
import type {
  ElasticsearchServiceStart,
  KibanaRequest,
  KibanaResponseFactory,
  Logger as ILogger,
  SecurityServiceStart,
} from '@kbn/core/server';
import type { UserStorageServiceStart } from '@kbn/core-user-storage-server';
import { GET_UNREAD_STATUS_PATH } from '../../common/routes';
import { getDisabledNamespaces } from '../lib/disabled_namespaces';
import { queryUnreadStatus } from '../lib/query_unread_status';
import { getReadState } from '../lib/read_state';
import { resolveNotificationVisibility } from '../lib/visibility';
import { NOTIFICATION_READ_AUTHZ, type NotificationRouteDeps } from './route_deps';
import { registerNotificationRoute } from './register_route';

/**
 * `GET /internal/notification_center/notifications/_unread_status`
 * Answers the bell badge for callers with profile-scoped read state.
 */
@injectable()
export class GetUnreadStatusRoute {
  static method = 'get' as const;
  static path = GET_UNREAD_STATUS_PATH;
  static options = { access: 'internal' as const };
  static security = NOTIFICATION_READ_AUTHZ;
  static validate = false as const;

  constructor(
    @inject(CoreStart('elasticsearch'))
    private readonly elasticsearch: ElasticsearchServiceStart,
    @inject(Logger) private readonly logger: ILogger,
    @inject(CoreStart('userStorage')) private readonly userStorage: UserStorageServiceStart,
    @inject(CoreStart('security')) private readonly security: SecurityServiceStart,
    @inject(Request) private readonly request: KibanaRequest,
    @inject(Response) private readonly response: KibanaResponseFactory
  ) {}

  async handle() {
    const visibility = resolveNotificationVisibility(this.request, this.security);
    const client = this.userStorage.asScoped(this.request);
    if (!client) {
      return this.response.forbidden({
        body: { message: 'A user profile is required to check unread status.' },
      });
    }

    const [readState, disabledNamespaces] = await Promise.all([
      getReadState(client, this.logger),
      getDisabledNamespaces(client, this.logger),
    ]);
    if (!readState) {
      return this.response.customError({
        statusCode: 500,
        body: { message: 'Failed to load unread status.' },
      });
    }

    const result = await queryUnreadStatus(
      { esClient: this.elasticsearch.client.asInternalUser, logger: this.logger },
      visibility,
      readState,
      disabledNamespaces
    );
    return this.response.ok({ body: result });
  }
}

/** Register the unread-status endpoint for callers with profile-scoped read state. */
export const registerGetUnreadStatusRoute = ({
  router,
  core,
  logger,
}: NotificationRouteDeps): void => {
  registerNotificationRoute(router, GetUnreadStatusRoute, async (_context, request, response) => {
    const [{ elasticsearch, userStorage, security }] = await core.getStartServices();
    return new GetUnreadStatusRoute(
      elasticsearch,
      logger,
      userStorage,
      security,
      request,
      response
    ).handle();
  });
};

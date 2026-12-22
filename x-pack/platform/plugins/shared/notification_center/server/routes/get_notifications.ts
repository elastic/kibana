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
  KibanaRequest,
  KibanaResponseFactory,
  Logger as ILogger,
  SecurityServiceStart,
} from '@kbn/core/server';
import type { IUserStorageClient } from '@kbn/core-user-storage-common';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { GET_NOTIFICATIONS_PATH } from '../../common/routes';
import { notificationQueryParamsSchema } from '../../common/notification_schema';
import type { NotificationQueryParamsParsed } from '../../common/types';
import { NOTIFICATION_READ_AUTHZ } from '../constants';
import { getDisabledNamespaces } from '../lib/disabled_namespaces';
import { NotificationQueryService } from '../lib/query_notifications';
import { ReadStateService } from '../lib/read_state';
import { DISABLED_IN_SPACE_MESSAGE, SpaceAvailabilityService } from '../lib/space_availability';
import { resolveNotificationVisibility } from '../lib/visibility';
import { ScopedUserStorage } from '../tokens';

/**
 * `GET /internal/notification_center/notifications`
 * Items carry the caller's `isRead` state. Results are limited to the current
 * space and to notifications addressed to the caller; the All privilege also
 * includes system notifications that name no user. Namespaces the caller turned
 * off are left out. Callers without a user profile get the list without `isRead`.
 */
@injectable()
export class GetNotificationsRoute {
  static method = 'get' as const;
  static path = GET_NOTIFICATIONS_PATH;
  static options = { access: 'internal' } as const;
  static security = NOTIFICATION_READ_AUTHZ;
  static validate = {
    query: buildRouteValidationWithZod(notificationQueryParamsSchema),
  };

  constructor(
    @inject(NotificationQueryService) private readonly notifications: NotificationQueryService,
    @inject(SpaceAvailabilityService) private readonly availability: SpaceAvailabilityService,
    @inject(ReadStateService) private readonly readState: ReadStateService,
    @inject(CoreStart('security')) private readonly security: SecurityServiceStart,
    @inject(ScopedUserStorage) private readonly userStorage: IUserStorageClient | null,
    @inject(Logger) private readonly logger: ILogger,
    @inject(Request)
    private readonly request: KibanaRequest<never, NotificationQueryParamsParsed, never>,
    @inject(Response) private readonly response: KibanaResponseFactory
  ) {}

  async handle() {
    if (await this.availability.isDisabled()) {
      return this.response.forbidden({ body: { message: DISABLED_IN_SPACE_MESSAGE } });
    }

    const visibility = resolveNotificationVisibility(this.request, this.security);
    // Start the read-state fetch first so it overlaps the preference read and, inside the query
    // service, the search itself. The search waits only for the disabled namespaces, because they
    // belong in the query filter.
    const readState = this.readState.hasUserProfile ? this.readState.get() : undefined;
    const disabledNamespaces = this.userStorage
      ? await getDisabledNamespaces(this.userStorage, this.logger)
      : [];
    const result = await this.notifications.query(
      this.request.query,
      visibility,
      readState,
      disabledNamespaces
    );
    return this.response.ok({ body: result });
  }
}

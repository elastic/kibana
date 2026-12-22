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
import { GET_UNREAD_STATUS_PATH } from '../../common/routes';
import { NOTIFICATION_READ_AUTHZ } from '../constants';
import { getDisabledNamespaces } from '../lib/disabled_namespaces';
import { UnreadStatusService } from '../lib/query_unread_status';
import { ReadStateService } from '../lib/read_state';
import { DISABLED_IN_SPACE_MESSAGE, SpaceAvailabilityService } from '../lib/space_availability';
import { resolveNotificationVisibility } from '../lib/visibility';
import { ScopedUserStorage } from '../tokens';

/**
 * `GET /internal/notification_center/notifications/_unread_status`
 * Answers the bell badge for callers with profile-scoped read state.
 */
@injectable()
export class GetUnreadStatusRoute {
  static method = 'get' as const;
  static path = GET_UNREAD_STATUS_PATH;
  static options = { access: 'internal' } as const;
  static security = NOTIFICATION_READ_AUTHZ;
  static validate = false as const;

  constructor(
    @inject(UnreadStatusService) private readonly unreadStatus: UnreadStatusService,
    @inject(ReadStateService) private readonly readState: ReadStateService,
    @inject(SpaceAvailabilityService) private readonly availability: SpaceAvailabilityService,
    @inject(CoreStart('security')) private readonly security: SecurityServiceStart,
    @inject(ScopedUserStorage) private readonly userStorage: IUserStorageClient | null,
    @inject(Logger) private readonly logger: ILogger,
    @inject(Request) private readonly request: KibanaRequest,
    @inject(Response) private readonly response: KibanaResponseFactory
  ) {}

  async handle() {
    if (await this.availability.isDisabled()) {
      return this.response.forbidden({ body: { message: DISABLED_IN_SPACE_MESSAGE } });
    }

    if (!this.readState.hasUserProfile || !this.userStorage) {
      return this.response.forbidden({
        body: { message: 'A user profile is required to check unread status.' },
      });
    }

    const visibility = resolveNotificationVisibility(this.request, this.security);
    const [readState, disabledNamespaces] = await Promise.all([
      this.readState.get(),
      getDisabledNamespaces(this.userStorage, this.logger),
    ]);
    if (!readState) {
      return this.response.customError({
        statusCode: 500,
        body: { message: 'Failed to load unread status.' },
      });
    }

    const result = await this.unreadStatus.query(readState, visibility, disabledNamespaces);
    return this.response.ok({ body: result });
  }
}

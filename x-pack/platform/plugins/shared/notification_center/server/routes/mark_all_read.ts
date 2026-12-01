/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable } from 'inversify';
import { CoreStart, Request, Response } from '@kbn/core-di-server';
import type { KibanaRequest, KibanaResponseFactory } from '@kbn/core/server';
import type { UserStorageServiceStart } from '@kbn/core-user-storage-server';
import { MARK_ALL_READ_PATH } from '../../common/routes';
import { markAllRead } from '../lib/read_state';
import { NOTIFICATION_MARK_AUTHZ, type NotificationRouteDeps } from './route_deps';
import { registerNotificationRoute } from './register_route';

/**
 * `POST /internal/notification_center/notifications/_mark_all_read`
 * Advances the user's `readAllBefore` marker to now and clears their per-id read overrides.
 * Anonymous users (no `profile_uid`) have no read-state, so the call is forbidden.
 */
@injectable()
export class MarkAllReadRoute {
  static method = 'post' as const;
  static path = MARK_ALL_READ_PATH;
  static options = { access: 'internal' as const };
  static security = NOTIFICATION_MARK_AUTHZ;
  static validate = false as const;

  constructor(
    @inject(CoreStart('userStorage')) private readonly userStorage: UserStorageServiceStart,
    @inject(Request) private readonly request: KibanaRequest,
    @inject(Response) private readonly response: KibanaResponseFactory
  ) {}

  async handle() {
    const client = this.userStorage.asScoped(this.request);
    if (!client) {
      return this.response.forbidden({
        body: { message: 'A user profile is required to modify read state.' },
      });
    }
    const readAllBefore = await markAllRead(client);
    return this.response.ok({ body: { success: true, read_all_before: readAllBefore } });
  }
}

/** Register the mark-all-read route. */
export const registerMarkAllReadRoute = ({ router, core }: NotificationRouteDeps): void => {
  registerNotificationRoute(router, MarkAllReadRoute, async (_context, request, response) => {
    const [{ userStorage }] = await core.getStartServices();
    return new MarkAllReadRoute(userStorage, request, response).handle();
  });
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, IRouter, Logger } from '@kbn/core/server';
import { apiPrivileges } from '../api_privileges';
import type { NotificationCenterPluginStart, NotificationCenterStartDependencies } from '../types';

export type NotificationCenterCoreSetup = CoreSetup<
  NotificationCenterStartDependencies,
  NotificationCenterPluginStart
>;

export interface NotificationRouteDeps {
  router: IRouter;
  core: NotificationCenterCoreSetup;
  logger: Logger;
}

/**
 * Read privilege is required to call the list and unread-status routes.
 * The All privilege's update API is checked and reported on `request.authzResult`
 * but does not gate the route: a read user still gets the notifications
 * addressed to them. All also includes system notifications that name no user.
 */
export const NOTIFICATION_READ_AUTHZ = {
  authz: {
    requiredPrivileges: [apiPrivileges.readNotifications],
    extendedPrivileges: [apiPrivileges.updateNotifications],
  },
};

/** Mark routes change the caller's read state. Only All grants that. */
export const NOTIFICATION_MARK_AUTHZ = {
  authz: {
    requiredPrivileges: [apiPrivileges.updateNotifications],
  },
};
